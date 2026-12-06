// Android の支払い通知 → 家計簿の「仮登録」データ
//
// ⚠️ 通知の文面は実機で確認が必要。いまは幅広い言い回しに対応する作り。
// 広告・キャンペーン・チャージ・受け取りの通知は登録しない。

import { parseYen } from './csv';
import type { Service, TxDraft } from './types';

export interface RawNotification {
  id: string;
  service: string;
  title: string;
  text: string;
  postedAt: number;
}

const toJstIso = (ms: number) => {
  const d = new Date(ms + 9 * 3600e3).toISOString().slice(0, 19);
  return `${d}+09:00`;
};

const PAYMENT_WORDS = /支払|決済|お会計|ご利用/;
const REFUND_WORDS = /返金|取り?消|キャンセル/;
const NOT_SPENDING = /チャージ|受け取|受取|送られ|入金|獲得|付与|キャンペーン|クーポン|当選|最大|相当|還元|残高不足|上限/;

const MERCHANT_PATTERNS: RegExp[] = [
  /(?:支払い先|お支払い先|ご利用店舗|利用店舗|店舗|加盟店)\s*[:：]\s*([^\n]+)/,
  /([^\s、。「」]{1,40}?)\s*で\s*[0-9０-９,，]+\s*円/,
  /([^\s、。「」]{1,40}?)\s*で\s*[¥￥]\s*[0-9０-９,，]+/,
  /([^\s、。「」]{1,40}?)\s*に\s*[0-9０-９,，]+\s*円/,
  /([^\s、。「」]{1,40}?)\s*(?:での|で)(?:お)?(?:支払い|決済)/,
];

export function parsePaymentNotification(n: RawNotification): TxDraft | null {
  if (n.service !== 'paypay' && n.service !== 'rakuten') return null;
  const body = `${n.title}\n${n.text}`.normalize('NFKC');

  const isRefund = REFUND_WORDS.test(body);
  if (!isRefund && (!PAYMENT_WORDS.test(body) || NOT_SPENDING.test(body))) return null;

  // 「398円」「¥398」どちらの書き方でも読む
  const amount = parseYen(body.match(/([0-9][0-9,]*)\s*円/)?.[1] ?? body.match(/¥\s*([0-9][0-9,]*)/)?.[1]);
  if (!amount || amount <= 0) return null;

  let merchant = '';
  for (const re of MERCHANT_PATTERNS) {
    const m = body.match(re);
    if (m?.[1]) {
      merchant = m[1].replace(/^(PayPay|楽天ペイ)[:：\s]*/, '').trim();
      if (merchant && !/^(PayPay|楽天ペイ|お支払い|支払い)$/.test(merchant)) break;
      merchant = '';
    }
  }

  return {
    service: n.service as Service,
    occurredAt: toJstIso(n.postedAt),
    merchant: merchant.slice(0, 80) || '不明',
    amount,
    direction: isRefund ? 'refund' : 'payment',
    status: 'pending',
    source: 'notification',
    needsReview: true,
  };
}

// ---- iPhone（iOS 27以上）：ショートカットが自分宛てに送った「通知の中継メール」 ----
// 件名に RELAY_SUBJECT を含み、本文に「タイトル: …」「本文: …」（ラベルが無くても可）

export const RELAY_SUBJECT = 'PAYLOG PayPay通知';
export const RELAY_SUBJECT_RAKUTEN = 'PAYLOG 楽天ペイ通知';

/** 中継メールの件名から、どのサービスの通知かを判定（どちらでもなければ null） */
export function relayService(subject: string): 'paypay' | 'rakuten' | null {
  if (subject.includes(RELAY_SUBJECT)) return 'paypay';
  if (subject.includes(RELAY_SUBJECT_RAKUTEN)) return 'rakuten';
  return null;
}

export function parseRelayMail(subject: string, body: string, dateIso: string, id: string): RawNotification | null {
  const service = relayService(subject);
  if (!service) return null;
  const text = body.replace(/\r/g, '').trim();
  const pick = (label: RegExp) => text.match(label)?.[1]?.trim() ?? '';
  const title = pick(/^(?:タイトル|title)\s*[:：]\s*(.*)$/im);
  const main = pick(/^(?:本文|body|メッセージ|message)\s*[:：]\s*([\s\S]*?)(?:\n(?:タイトル|title|サブタイトル|subtitle)\s*[:：]|$)/im);
  const posted = Date.parse(dateIso);
  if (!Number.isFinite(posted)) return null;
  return {
    id,
    service,
    title: title || (service === 'paypay' ? 'PayPay' : '楽天ペイ'),
    text: main || text.replace(/^PAYLOG\s*$/im, '').trim(),
    postedAt: posted,
  };
}
