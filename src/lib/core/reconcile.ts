// 通知で「仮登録」した取引を、あとから来た確実なデータ（CSV・メール）で「確定」に置き換える
//
// 同じ取引とみなす条件：同じサービス・同じ金額・同じ支払い/返金・時刻の差が15分以内
// （通知の時刻と決済の時刻は少しずれることがあるため）
// 店名は通知では不正確なことが多いので条件に入れない。

import type { Transaction, TxDraft } from './types';

const WINDOW_MS = 15 * 60 * 1000;

export interface ReconcileResult {
  /** 置き換えで消す仮登録のID */
  replacePendingIds: string[];
  /** 置き換え時に引き継ぐカテゴリ（ユーザーが直していた場合） */
  inheritCategory: Map<TxDraft, string>;
}

export function reconcilePending(drafts: TxDraft[], existing: Transaction[]): ReconcileResult {
  const pending = existing.filter((t) => t.status === 'pending' && t.source === 'notification');
  const used = new Set<string>();
  const inheritCategory = new Map<TxDraft, string>();

  for (const d of drafts) {
    if (d.status !== 'confirmed') continue;
    const t = Date.parse(d.occurredAt);
    let best: Transaction | undefined;
    let bestDiff = Infinity;
    for (const p of pending) {
      if (used.has(p.id) || p.service !== d.service || p.amount !== d.amount || p.direction !== d.direction) continue;
      const diff = Math.abs(Date.parse(p.occurredAt) - t);
      if (diff <= WINDOW_MS && diff < bestDiff) {
        best = p;
        bestDiff = diff;
      }
    }
    if (best) {
      used.add(best.id);
      if (best.categoryId !== 'other') inheritCategory.set(d, best.categoryId);
    }
  }
  return { replacePendingIds: [...used], inheritCategory };
}
