// Gmail から楽天ペイの「ご利用内容確認／お支払い完了／取消」メールを読み取って取り込む
// （claude.ai 上のページ版。本人がつないだ Gmail を、本人の権限で読む）
//
// 流れ：前回確認した日の前日以降の楽天ペイのメールを検索 → まだ読んでいないメールだけ本文を取得
//       → 読み取り → 仮登録との照合・カテゴリ分類・重複チェック → 保存
// 本文は読み取ったらすぐ捨て、保存しない。

/* eslint-disable @typescript-eslint/no-explicit-any */
import { parsePaymentNotification, parseRelayMail, RELAY_SUBJECT, RELAY_SUBJECT_RAKUTEN, relayService } from './core/notification';
import { isRakutenOnlineMail, parseRakutenMail, parseRakutenOnlineMail, RAKUTEN_ONLINE_SENDER } from './core/rakutenMail';
import type { Transaction, TxDraft } from './core/types';
import { aiCategorize } from './ai';
import type { ArtifactStore } from './artifactStore';
import { useCapability } from './claudeHost';
import { applyAiCategories, commitImport, previewImport } from './importer';

export const GMAIL_SERVER = 'Gmail';
const SENDER = 'no-reply@pay.rakuten.co.jp';
const SUBJECT_OK = /ご利用内容確認|お支払い完了|取消/;
const MAX_PER_RUN = 200; // 1回で読むメールの上限（Gmailへの呼び出しを増やしすぎない）
const PARALLEL = 3;

export type GmailErrorKind = 'not_connected' | 'reauth' | 'not_allowed' | 'busy' | 'failed';

export class GmailSyncError extends Error {
  constructor(public kind: GmailErrorKind, message: string) {
    super(message);
  }
}

export function gmailErrorFrom(e: any): GmailSyncError {
  switch (e?.code) {
    case 'server_not_connected':
    case 'server_not_found':
    case 'selection_required':
      return new GmailSyncError('not_connected', 'Gmailがつながっていません。claude.ai の設定 →「コネクタ」でGmailを接続してください。');
    case 'needs_reauth':
      return new GmailSyncError('reauth', 'Gmailの接続が切れています。claude.ai の設定 →「コネクタ」でGmailを接続し直してください。');
    case 'not_in_manifest':
    case 'approval_required':
    case 'blocked_by_policy':
    case 'not_granted':
    case 'consent_required':
      return new GmailSyncError('not_allowed', 'PAYLOG AI がGmailを使う許可がありません。もう一度ボタンを押して「許可」を選んでください。');
    case 'server_unavailable':
    case 'rate_limited':
      return new GmailSyncError('busy', 'Gmailが混み合っています。少し時間をおいてもう一度お試しください。');
    default:
      return new GmailSyncError('failed', 'Gmailから読み込めませんでした。時間をおいてもう一度お試しください。');
  }
}

const afterDate = (since: Date) => {
  const d = new Date(since.getTime() + 9 * 3600e3 - 86400e3); // 日本時間の前日
  return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`;
};

/** Gmail の検索条件：楽天ペイのメール（日付は前日から：日付の境目でメールを取りこぼさないため） */
export function buildQuery(since: Date): string {
  return `(from:${SENDER} OR from:${RAKUTEN_ONLINE_SENDER}) after:${afterDate(since)}`;
}

/** Gmail の検索条件：iPhoneのショートカットが自分宛てに送った PayPay 通知の中継メール */
export function buildRelayQuery(since: Date): string {
  return `(subject:"${RELAY_SUBJECT}" OR subject:"${RELAY_SUBJECT_RAKUTEN}") after:${afterDate(since)}`;
}

const addr = (v: unknown) => String(v ?? '').toLowerCase().replace(/^.*</, '').replace(/>.*$/, '').trim();

/** 自分から自分へ送ったメールか（他人が送った偽の中継メールを受け付けないため） */
export function isSelfSent(msg: any): boolean {
  const from = addr(msg?.sender);
  const to = (Array.isArray(msg?.toRecipients) ? msg.toRecipients : []).map(addr);
  return !!from && to.includes(from);
}

export interface MailRef {
  id: string;
  subject: string;
  sender: string;
}

/** 検索結果から、楽天ペイの対象メールのIDを集める */
export function pickMessages(payload: any): MailRef[] {
  const out: MailRef[] = [];
  for (const th of Array.isArray(payload?.threads) ? payload.threads : []) {
    for (const m of Array.isArray(th?.messages) ? th.messages : []) {
      const id = typeof m?.id === 'string' ? m.id : '';
      const subject = typeof m?.subject === 'string' ? m.subject : '';
      const sender = typeof m?.sender === 'string' ? m.sender.toLowerCase() : '';
      const ok = (sender.endsWith('@pay.rakuten.co.jp') && SUBJECT_OK.test(subject)) || isRakutenOnlineMail(subject, sender);
      if (id && ok) out.push({ id, subject, sender });
    }
  }
  return out;
}

/** 検索結果から、PayPay 通知の中継メールを集める */
export function pickRelayMessages(payload: any): MailRef[] {
  const out: MailRef[] = [];
  for (const th of Array.isArray(payload?.threads) ? payload.threads : []) {
    for (const m of Array.isArray(th?.messages) ? th.messages : []) {
      const id = typeof m?.id === 'string' ? m.id : '';
      const subject = typeof m?.subject === 'string' ? m.subject : '';
      if (id && relayService(subject)) out.push({ id, subject, sender: String(m?.sender ?? '') });
    }
  }
  return out;
}

export interface FetchResult {
  drafts: TxDraft[];
  readIds: string[];
  unreadable: number;
  more: boolean; // 上限に達して読み残しがある
}

/** Gmail から新しい楽天ペイのメールを読んで、取り込み候補にする */
export async function fetchRakutenFromGmail(
  mcp: any,
  since: Date,
  seen: Set<string>,
  onProgress?: (done: number, total: number) => void,
): Promise<FetchResult> {
  const call = async (tool: string, input: unknown) => {
    try {
      return (await mcp.callTool(GMAIL_SERVER, tool, input)).payload;
    } catch (e) {
      throw gmailErrorFrom(e);
    }
  };

  // 1) 検索（ページをめくって集める）：楽天ペイのメール ＋ iPhoneからの PayPay 通知中継メール
  const refs: (MailRef & { relay?: boolean })[] = [];
  let more = false;
  const add = (list: MailRef[], relay: boolean) => {
    for (const r of list) if (!seen.has(r.id) && !refs.some((x) => x.id === r.id)) refs.push({ ...r, relay });
  };
  const collect = async (query: string, pick: (payload: any) => MailRef[], relay: boolean) => {
    let pageToken: string | undefined;
    for (let page = 0; page < 10; page++) {
      const payload = await call('search_threads', { query, pageSize: 50, view: 'THREAD_VIEW_MINIMAL', ...(pageToken ? { pageToken } : {}) });
      add(pick(payload), relay);
      // 同じ件名のメールはGmailで1つのスレッドにまとまり、検索結果には一部（新しい方）しか載らない。
      // スレッドを開いて、中のメールを全部集める（取りこぼし防止）
      const threadIds: string[] = (Array.isArray(payload?.threads) ? payload.threads : [])
        .map((th: any) => (typeof th?.id === 'string' ? th.id : ''))
        .filter(Boolean);
      for (let i = 0; i < threadIds.length; i += PARALLEL) {
        const chunk = threadIds.slice(i, i + PARALLEL);
        const full = await Promise.all(
          chunk.map((threadId) => call('get_thread', { threadId, messageFormat: 'MINIMAL' }).catch(() => null)),
        );
        for (const th of full) if (th && Array.isArray(th.messages)) add(pick({ threads: [th] }), relay);
      }
      pageToken = typeof payload?.nextPageToken === 'string' && payload.nextPageToken ? payload.nextPageToken : undefined;
      if (!pageToken || refs.length >= MAX_PER_RUN) {
        more = more || !!pageToken;
        break;
      }
    }
  };
  await collect(buildQuery(since), pickMessages, false);
  await collect(buildRelayQuery(since), pickRelayMessages, true);
  const todo = refs.slice(0, MAX_PER_RUN);
  more = more || refs.length > MAX_PER_RUN;

  // 2) 本文を読む（少しずつ並行して）
  const drafts: TxDraft[] = [];
  const readIds: string[] = [];
  let unreadable = 0;
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const ref = todo[next++];
      const msg = await call('get_message', { messageId: ref.id, messageFormat: 'PLAIN_TEXT' });
      const sender = String(msg?.sender ?? '').toLowerCase();
      if (ref.relay) {
        // iPhoneのショートカットからの中継メール：自分宛てのものだけ。支払いの通知だけを仮登録
        const raw = isSelfSent(msg)
          ? parseRelayMail(String(msg?.subject ?? ''), String(msg?.plaintextBody ?? ''), String(msg?.date ?? ''), ref.id)
          : null;
        const draft = raw ? parsePaymentNotification(raw) : null;
        if (draft) drafts.push(draft);
      } else if (isRakutenOnlineMail(String(msg?.subject ?? ref.subject), sender)) {
        // 楽天ペイ（オンライン決済）
        const { draft } = parseRakutenOnlineMail(String(msg?.subject ?? ref.subject), String(msg?.plaintextBody ?? ''));
        if (draft) drafts.push(draft);
        else unreadable++;
      } else if (sender.endsWith('@pay.rakuten.co.jp')) {
        const { draft } = parseRakutenMail(String(msg?.subject ?? ref.subject), String(msg?.plaintextBody ?? ''));
        if (draft) drafts.push({ ...draft, memo: undefined });
        else unreadable++;
      }
      readIds.push(ref.id);
      onProgress?.(++done, todo.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, todo.length) }, worker));
  return { drafts, readIds, unreadable, more };
}

export interface SyncSummary {
  inserted: number;
  checked: number;
  unreadable: number;
  more: boolean;
}

/**
 * 取り込みを1回実行する。
 * firstDays：初回（まだ一度も取り込んでいない時）に何日前までさかのぼるか
 */
/** Gmailの読み方の版（2：スレッドを開いて全部のメールを読む／3：オンライン決済のメールも読む） */
export const SCAN_VERSION = 4; // 3：楽天ペイ（オンライン決済）／4：楽天ペイの通知中継

export async function runGmailSync(
  store: ArtifactStore,
  existing: Transaction[],
  opts: { firstDays?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<SyncSummary> {
  const mcp = await useCapability('mcp');
  if (!mcp) throw new GmailSyncError('not_allowed', 'この画面ではGmailを使えません（claude.ai 上で開いてください）。');
  const prefs = await store.getPrefs();
  const startedAt = new Date();
  // 方式を直した版（スレッドの中のメールも読む）にまだなっていなければ、過去90日を一度だけ読み直す
  const rescan = (prefs.gmailScanVersion ?? 1) < SCAN_VERSION;
  const since =
    prefs.gmailLastSync && !rescan ? new Date(prefs.gmailLastSync) : new Date(Date.now() - (opts.firstDays ?? 90) * 86400e3);

  const res = await fetchRakutenFromGmail(mcp, since, new Set(prefs.gmailSeen), opts.onProgress);
  let inserted = 0;
  if (res.drafts.length > 0) {
    const preview = await previewImport(store, res.drafts, existing);
    preview.ready = applyAiCategories(preview.ready, await aiCategorize(preview.unknownMerchants));
    inserted = await commitImport(store, preview);
  }
  await store.setPrefs({
    gmailSync: true,
    // 読み残しがあるときは、次回も同じ日から続ける
    gmailLastSync: res.more ? prefs.gmailLastSync : startedAt.toISOString(),
    gmailSeen: [...prefs.gmailSeen, ...res.readIds],
    ...(res.more ? {} : { gmailScanVersion: SCAN_VERSION }),
  });
  return { inserted, checked: res.readIds.length, unreadable: res.unreadable, more: res.more };
}
