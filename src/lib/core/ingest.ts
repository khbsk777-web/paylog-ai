// Google の自動スクリプト（Apps Script）から届いたメールを、取引データに変える（サーバー・アプリ共通）
// ・楽天ペイ：送信元が @pay.rakuten.co.jp のもの。なりすまし判定（DKIM）が pass でなければ「要確認」
// ・PayPay／楽天ペイ（iPhoneの通知中継）：件名が「PAYLOG PayPay通知」「PAYLOG 楽天ペイ通知」で、送信元＝宛先（自分から自分）のものだけ
import { categorizeByRules } from './categories';
import { makeDedupeKey, normalizeMerchant } from './dedupe';
import { parsePaymentNotification, parseRelayMail, relayService } from './notification';
import { isRakutenOnlineMail, parseRakutenMail, parseRakutenOnlineMail } from './rakutenMail';
import type { TxDraft } from './types';

export interface IngestMail {
  id: string;
  subject: string;
  from: string;
  to: string[];
  date: string; // ISO
  body: string; // プレーンテキスト
  dkim?: 'pass' | 'fail' | 'none';
}

export interface IngestRow {
  service: TxDraft['service'];
  occurred_at: string;
  merchant: string;
  amount: number;
  direction: TxDraft['direction'];
  status: TxDraft['status'];
  category_id: string;
  source: TxDraft['source'];
  external_id: string | null;
  dedupe_key: string;
  memo: string | null;
  needs_review: boolean;
}

/** Googleスクリプトが探すメールの条件（サーバーから配るので、送信元が増えてもスクリプトの貼り直しは不要） */
export const INGEST_QUERY =
  '(from:no-reply@pay.rakuten.co.jp OR from:order@mail.checkout.rakuten.co.jp OR subject:"PAYLOG PayPay通知" OR subject:"PAYLOG 楽天ペイ通知")';

export const INGEST_LIMITS = { maxMails: 50, maxBody: 20000 } as const;

const addr = (v: string) => v.toLowerCase().replace(/^.*</, '').replace(/>.*$/, '').trim();

export function mailToDraft(m: IngestMail): TxDraft | null {
  const from = addr(m.from);
  const body = String(m.body ?? '').slice(0, INGEST_LIMITS.maxBody);
  if (relayService(m.subject)) {
    if (!from || !(m.to ?? []).map(addr).includes(from)) return null; // 自分宛て以外は受け付けない
    const raw = parseRelayMail(m.subject, body, m.date, m.id);
    return raw ? parsePaymentNotification(raw) : null;
  }
  if (isRakutenOnlineMail(m.subject, from)) {
    // 楽天ペイ（オンライン決済）の注文受付メール
    const { draft } = parseRakutenOnlineMail(m.subject, body);
    return draft ? { ...draft, needsReview: draft.needsReview || m.dkim !== 'pass' } : null;
  }
  if (from.endsWith('@pay.rakuten.co.jp')) {
    const { draft } = parseRakutenMail(m.subject, body);
    if (!draft) return null;
    return { ...draft, memo: undefined, needsReview: draft.needsReview || m.dkim !== 'pass' };
  }
  return null;
}

export function mailsToRows(mails: IngestMail[]): { rows: IngestRow[]; unreadable: number } {
  const rows: IngestRow[] = [];
  let unreadable = 0;
  for (const m of mails.slice(0, INGEST_LIMITS.maxMails)) {
    const d = mailToDraft(m);
    if (!d) {
      unreadable++;
      continue;
    }
    const cat = categorizeByRules(d.merchant, [], normalizeMerchant);
    rows.push({
      service: d.service,
      occurred_at: d.occurredAt,
      merchant: d.merchant.slice(0, 120),
      amount: d.amount,
      direction: d.direction,
      status: d.status,
      category_id: cat ?? 'other',
      source: d.source,
      external_id: d.externalId ?? null,
      dedupe_key: makeDedupeKey(d),
      memo: d.memo ?? null,
      needs_review: !!d.needsReview || !cat,
    });
  }
  return { rows, unreadable };
}
