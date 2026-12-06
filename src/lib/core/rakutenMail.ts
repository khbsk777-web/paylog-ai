// 楽天ペイ「ご利用内容確認」メールの読み取り
//
// ⚠️ メールの正確な書式は実物で最終確認が必要です。
// 「ラベル：値」の形を幅広く探す方式にし、必須項目（日時・金額）が無ければ
// 勝手に登録せず「要確認」に回します。

import { parseJstDate, parseYen } from './csv';
import type { TxDraft } from './types';

/** 楽天ペイの正規の送信元として受け付けるドメイン（実物のメールで要確認） */
export const RAKUTEN_SENDER_DOMAINS = ['rakuten.co.jp', 'mail.rakuten.co.jp', 'pay.rakuten.co.jp', 'mail.checkout.rakuten.co.jp', 'rakuten-pay.jp'];

export function isTrustedRakutenSender(fromAddress: string): boolean {
  const domain = fromAddress.toLowerCase().split('@')[1]?.replace(/>$/, '').trim() ?? '';
  return RAKUTEN_SENDER_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d));
}

const LABELS = {
  date: ['ご利用日時', '利用日時', 'ご利用日', '決済日時', '日時'],
  merchant: ['ご利用店舗', '利用店舗', 'ご利用先', '店舗名', '店舗'],
  amount: ['決済総額', 'お支払い金額', 'ご利用金額', '支払金額', '決済金額', '合計'],
  slip: ['伝票番号', '取引番号', '注文番号'],
  kind: ['お取引内容', '取引内容'],
} as const;

/** HTMLメールを簡単なテキストに変換 */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '：')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&yen;/g, '¥')
    .replace(/&#165;/g, '¥');
}

function findValue(lines: string[], labels: readonly string[]): string | undefined {
  for (const label of labels) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const pos = line.indexOf(label);
      if (pos < 0) continue;
      const rest = line
        .slice(pos + label.length)
        .replace(/^[\s　]*[:：]?[\s　]*/, '')
        .replace(/^[：:\s　]+/, '')
        .trim();
      if (rest) return rest;
      // ラベルの次の行に値があるパターン
      const next = lines.slice(i + 1).find((l) => l.trim() !== '');
      if (next) return next.trim();
    }
  }
  return undefined;
}

export interface RakutenParseResult {
  draft?: TxDraft;
  reason?: string;
}

export function parseRakutenMail(subject: string, body: string): RakutenParseResult {
  const text = /<\w+[^>]*>/.test(body) ? htmlToText(body) : body;
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^[\s　>]+/, ''));

  // 「お取引内容」（決済／取消）があればそれで判断。なければ件名・冒頭で判断
  const kind = findValue(lines, LABELS.kind);
  const isCancel = kind
    ? /返金|取り?消|キャンセル/.test(kind)
    : /返金|取り?消|キャンセル/.test(subject) || /返金|取り?消|キャンセル/.test(lines.slice(0, 15).join(''));
  const isRakutenPay = /楽天ペイ/.test(subject) || /楽天ペイ/.test(text);
  if (!isRakutenPay) return { reason: '楽天ペイのメールではありません' };

  const occurredAt = parseJstDate(findValue(lines, LABELS.date));
  const amountRaw = findValue(lines, LABELS.amount);
  const amount = parseYen(amountRaw?.match(/[¥￥]?\s*[\d,，０-９]+\s*円?/)?.[0]);
  if (!occurredAt) return { reason: '日時が読み取れません' };
  if (!amount || amount <= 0) return { reason: '金額が読み取れません' };

  const merchant = findValue(lines, LABELS.merchant)?.slice(0, 80) || '不明';
  const slip = findValue(lines, LABELS.slip)?.match(/[A-Za-z0-9\-]+/)?.[0];

  return {
    draft: {
      service: 'rakuten',
      occurredAt,
      merchant,
      amount,
      direction: isCancel ? 'refund' : 'payment',
      status: 'confirmed',
      source: 'email',
      externalId: slip,
      needsReview: merchant === '不明' || !slip,
    },
  };
}

// ---- 楽天ペイ（オンライン決済）：「楽天ペイ 注文受付（自動配信メール）」order@mail.checkout.rakuten.co.jp ----
// 本文はHTMLのみ。ご注文番号・ご注文日・ご注文金額（ポイント利用前の金額）・ご利用サイトを読む

export const RAKUTEN_ONLINE_SENDER = 'order@mail.checkout.rakuten.co.jp';

export function isRakutenOnlineMail(subject: string, from: string): boolean {
  return from.toLowerCase().includes('@mail.checkout.rakuten.co.jp') && /注文受付|キャンセル|取消|取り消/.test(subject);
}

export function parseRakutenOnlineMail(subject: string, body: string): RakutenParseResult {
  const text = htmlToText(body.replace(/<head[\s\S]*?<\/head>/i, '').replace(/<!--[\s\S]*?-->/g, ''));
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s　：:]+/, '').replace(/[\s　]+$/, ''))
    .filter((l) => l !== '' && !/^[：:]+$/.test(l));
  const isCancel = /キャンセル|取消|取り消/.test(subject);
  const occurredAt = parseJstDate(findValue(lines, ['ご注文日', 'ご利用日']));
  const amountRaw = findValue(lines, ['ご注文金額', 'お支払い金額']);
  const amount = parseYen(amountRaw?.match(/[\d,，０-９]+\s*円?/)?.[0]);
  if (!occurredAt) return { reason: '日時が読み取れません' };
  if (!amount || amount <= 0) return { reason: '金額が読み取れません' };
  const site = findValue(lines, ['ご利用サイト']) ?? text.match(/提携サイト「([^」]+)」/)?.[1];
  const merchant = (site ?? '不明').normalize('NFKC').replace(/^[：:\s]+|[：:\s]+$/g, '').slice(0, 80) || '不明';
  const order = findValue(lines, ['ご注文番号'])?.match(/[A-Za-z0-9_\-]+/)?.[0];
  return {
    draft: {
      service: 'rakuten',
      occurredAt,
      merchant,
      amount,
      direction: isCancel ? 'refund' : 'payment',
      status: 'confirmed',
      source: 'email',
      externalId: order ? `online:${order}` : undefined,
      needsReview: merchant === '不明' || !order,
    },
  };
}
