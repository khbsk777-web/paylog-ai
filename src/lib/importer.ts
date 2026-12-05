// 取り込みの共通処理：仮登録との照合 → カテゴリ自動分類 → 重複チェック → 登録

import { categorizeByRules } from './core/categories';
import { dedupe, normalizeMerchant, type DedupeResult } from './core/dedupe';
import { reconcilePending } from './core/reconcile';
import type { Transaction, TxDraft } from './core/types';
import type { DataStore } from './store';

export const newId = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

export interface ImportPreview {
  result: DedupeResult;
  ready: Transaction[];
  /** 確定データで置き換える「仮登録」のID */
  replacePendingIds: string[];
  /** AIに分類を頼む店名（辞書で決まらなかったもの） */
  unknownMerchants: string[];
  /** 元の支払いが届いたので、集計に戻す取消（返金）のID */
  reviveRefundIds: string[];
}

export const ORPHAN_REFUND_MEMO = '元の支払いが見つからないため、集計に含めていません';

/**
 * 楽天ペイの取消（返金）は、元の支払い（同じ伝票番号）があるときだけ集計に入れる。
 * 元の支払いがない取消を数えると、合計がマイナスになってしまうため。
 * ※ PayPay は返金に別の取引番号が付くので対象外（CSVの返金はそのまま数える）。
 */
export function pairRefunds(ready: Transaction[], existing: Transaction[]): { ready: Transaction[]; reviveRefundIds: string[] } {
  const key = (t: Pick<Transaction, 'service' | 'externalId'>) => `${t.service}:${t.externalId}`;
  const paid = new Set(
    [...existing, ...ready].filter((t) => t.direction === 'payment' && t.externalId && t.status !== 'cancelled').map(key),
  );
  const out = ready.map((t) =>
    t.service === 'rakuten' && t.direction === 'refund' && t.externalId && !paid.has(key(t))
      ? { ...t, status: 'cancelled' as const, needsReview: true, memo: ORPHAN_REFUND_MEMO }
      : t,
  );
  const newPaid = new Set(ready.filter((t) => t.direction === 'payment' && t.externalId).map(key));
  const reviveRefundIds = existing
    .filter((t) => t.service === 'rakuten' && t.direction === 'refund' && t.status === 'cancelled' && t.memo === ORPHAN_REFUND_MEMO && t.externalId && newPaid.has(key(t)))
    .map((t) => t.id);
  return { ready: out, reviveRefundIds };
}

export async function previewImport(store: DataStore, drafts: TxDraft[], existing: Transaction[]): Promise<ImportPreview> {
  const rules = await store.rules();
  const { replacePendingIds, inheritCategory } = reconcilePending(drafts, existing);
  const replaced = new Set(replacePendingIds);
  const result = dedupe(drafts, existing.filter((t) => !replaced.has(t.id)));

  const unknown = new Set<string>();
  const ready = result.toInsert.map<Transaction>((d) => {
    const original = drafts.find((x) => x.occurredAt === d.occurredAt && x.amount === d.amount && x.merchant === d.merchant);
    const categoryId =
      d.categoryId ??
      (original && inheritCategory.get(original)) ??
      categorizeByRules(d.merchant, rules, normalizeMerchant) ??
      'other';
    if (categoryId === 'other' && d.merchant !== '不明') unknown.add(d.merchant);
    return { ...d, id: newId(), categoryId, needsReview: d.needsReview || categoryId === 'other' };
  });
  const paired = pairRefunds(ready, existing);
  return { result, ready: paired.ready, replacePendingIds, unknownMerchants: [...unknown], reviveRefundIds: paired.reviveRefundIds };
}

/** 登録の実行。置き換え対象の仮登録を消してから、確定データを入れる */
export async function commitImport(store: DataStore, preview: ImportPreview): Promise<number> {
  for (const id of preview.replacePendingIds) await store.remove(id);
  const n = await store.insertMany(preview.ready);
  for (const id of preview.reviveRefundIds ?? []) await store.update(id, { status: 'confirmed', needsReview: false, memo: '' });
  return n;
}

/** AIの分類結果を反映（辞書で決まらなかった店だけ） */
export function applyAiCategories(ready: Transaction[], result: Record<string, string>): Transaction[] {
  return ready.map((t) => {
    const c = result[t.merchant];
    if (!c || c === 'other' || t.categoryId !== 'other') return t;
    const keepReview = t.source === 'notification' || t.memo === ORPHAN_REFUND_MEMO;
    return { ...t, categoryId: c, needsReview: keepReview };
  });
}
