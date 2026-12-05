// 二重登録防止
//
// ルール：
// 1. 取引番号・伝票番号があれば「サービス＋番号＋支払い/返金」で判定（確実）
// 2. なければ「サービス＋日時(分まで)＋金額＋店名＋支払い/返金」で判定
// 3. 同じ日・同じ金額・同じ店のものは消さずに「重複かも？」として確認に回す

import type { Transaction, TxDraft } from './types';

export function normalizeMerchant(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/[\s　・･\-－ー]/g, '')
    .toLowerCase();
}

export function makeDedupeKey(d: Pick<TxDraft, 'service' | 'externalId' | 'occurredAt' | 'amount' | 'merchant' | 'direction'>): string {
  if (d.externalId) return `${d.service}:id:${d.externalId}:${d.direction}`;
  const minute = d.occurredAt.slice(0, 16); // YYYY-MM-DDTHH:MM
  return `${d.service}:fp:${minute}:${d.amount}:${normalizeMerchant(d.merchant)}:${d.direction}`;
}

export interface DedupeResult {
  toInsert: (TxDraft & { dedupeKey: string })[];
  duplicates: (TxDraft & { dedupeKey: string })[];
  maybeDuplicates: (TxDraft & { dedupeKey: string; similarTo: string })[];
}

export function dedupe(drafts: TxDraft[], existing: Pick<Transaction, 'id' | 'dedupeKey' | 'service' | 'occurredAt' | 'amount' | 'merchant' | 'direction'>[]): DedupeResult {
  const seen = new Set(existing.map((e) => e.dedupeKey));
  const result: DedupeResult = { toInsert: [], duplicates: [], maybeDuplicates: [] };

  // 番号つき(CSV/メール)と番号なし(通知など)で同じ取引が来た場合の照合用
  // 番号が両方にあれば番号だけで判断できるので、ゆるい照合はどちらかに番号がない時だけ使う
  const loose = new Map<string, { ref: string; hasId: boolean }>();
  const looseKey = (x: { service: string; occurredAt: string; amount: number; merchant: string; direction: string }) =>
    `${x.service}:${x.occurredAt.slice(0, 10)}:${x.amount}:${normalizeMerchant(x.merchant)}:${x.direction}`;
  const hasId = (key: string) => key.includes(':id:');
  existing.forEach((e) => loose.set(looseKey(e), { ref: e.id, hasId: hasId(e.dedupeKey) }));

  for (const d of drafts) {
    const dedupeKey = makeDedupeKey(d);
    const item = { ...d, dedupeKey };
    if (seen.has(dedupeKey)) {
      result.duplicates.push(item);
      continue;
    }
    seen.add(dedupeKey);
    const similar = loose.get(looseKey(d));
    if (similar && !(similar.hasId && d.externalId)) {
      result.maybeDuplicates.push({ ...item, similarTo: similar.ref });
      continue;
    }
    loose.set(looseKey(d), { ref: dedupeKey, hasId: !!d.externalId });
    result.toInsert.push(item);
  }
  return result;
}
