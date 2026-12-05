// 集計・月末予測・前月比較・ムダ遣いの検出（AIを使わない計算部分）

import type { Service, Transaction } from './types';

const jstParts = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours() };
};

export const monthKey = (iso: string) => {
  const { y, m } = jstParts(iso);
  return `${y}-${String(m).padStart(2, '0')}`;
};

export const prevMonthKey = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

export const daysInMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

const counted = (t: Transaction) => t.status === 'confirmed' || t.status === 'pending';
const signed = (t: Transaction) => (t.direction === 'refund' ? -t.amount : t.amount);

/** 支出の合計（返金は差し引く・取消済みは数えない） */
export function total(txs: Transaction[]): number {
  return txs.filter(counted).reduce((s, t) => s + signed(t), 0);
}

export const inMonth = (txs: Transaction[], ym: string) => txs.filter((t) => monthKey(t.occurredAt) === ym);
export const inYear = (txs: Transaction[], y: number) => txs.filter((t) => monthKey(t.occurredAt).startsWith(`${y}-`));

export function byKey<K extends string>(txs: Transaction[], key: (t: Transaction) => K): Record<K, number> {
  const out = {} as Record<K, number>;
  txs.filter(counted).forEach((t) => {
    const k = key(t);
    out[k] = (out[k] ?? 0) + signed(t);
  });
  return out;
}

export const byCategory = (txs: Transaction[]) => byKey(txs, (t) => t.categoryId);
export const byService = (txs: Transaction[]) => byKey<Service>(txs, (t) => t.service);

/** 年間の月別合計（1〜12月） */
export function monthlySeries(txs: Transaction[], year: number): number[] {
  return Array.from({ length: 12 }, (_, i) => total(inMonth(txs, `${year}-${String(i + 1).padStart(2, '0')}`)));
}

/**
 * 月末の支出予測
 * 今月の使ったペース（1日あたり）で残りの日数を伸ばす。
 * 月初（5日以内）はデータが少なくブレるので、前月の実績と混ぜて安定させる。
 */
export function forecastMonthEnd(txs: Transaction[], ym: string, today: Date): number {
  const spent = total(inMonth(txs, ym));
  const days = daysInMonth(ym);
  const { day } = jstParts(today.toISOString());
  const elapsed = Math.min(Math.max(day, 1), days);
  const pace = (spent / elapsed) * days;
  const prev = total(inMonth(txs, prevMonthKey(ym)));
  if (elapsed <= 5 && prev > 0) {
    const w = elapsed / 6;
    return Math.round(Math.max(spent, pace * w + prev * (1 - w)));
  }
  return Math.round(Math.max(spent, pace));
}

export interface MonthCompare {
  current: number;
  previous: number;
  diff: number;
  ratio: number | null; // 前月が0のときは null
}

export function compareWithPrevMonth(txs: Transaction[], ym: string): MonthCompare {
  const current = total(inMonth(txs, ym));
  const previous = total(inMonth(txs, prevMonthKey(ym)));
  return { current, previous, diff: current - previous, ratio: previous > 0 ? current / previous : null };
}

export interface WasteSignal {
  kind: 'frequent_small' | 'late_night' | 'category_jump';
  title: string;
  detail: string;
  amount: number;
}

/** ルールで見つけるムダ遣いのサイン（AIに渡す材料にもなる） */
export function detectWaste(txs: Transaction[], ym: string, categoryName: (id: string) => string): WasteSignal[] {
  const month = inMonth(txs, ym).filter((t) => counted(t) && t.direction === 'payment');
  const signals: WasteSignal[] = [];

  // 1. 1,000円未満の買い物を同じ店で何度も
  const small = new Map<string, { n: number; sum: number }>();
  month.filter((t) => t.amount < 1000).forEach((t) => {
    const v = small.get(t.merchant) ?? { n: 0, sum: 0 };
    small.set(t.merchant, { n: v.n + 1, sum: v.sum + t.amount });
  });
  [...small.entries()]
    .filter(([, v]) => v.n >= 8)
    .sort((a, b) => b[1].sum - a[1].sum)
    .slice(0, 2)
    .forEach(([name, v]) =>
      signals.push({
        kind: 'frequent_small',
        title: `${name}で少額の買い物が${v.n}回`,
        detail: `1回は小さくても、合計${v.sum.toLocaleString()}円になっています。`,
        amount: v.sum,
      }),
    );

  // 2. 深夜（23時〜4時）の支払い
  const late = month.filter((t) => {
    const h = jstParts(t.occurredAt).hour;
    return h >= 23 || h < 4;
  });
  if (late.length >= 4) {
    const sum = late.reduce((s, t) => s + t.amount, 0);
    signals.push({ kind: 'late_night', title: `深夜の支払いが${late.length}回`, detail: `合計${sum.toLocaleString()}円。`, amount: sum });
  }

  // 3. 前月より大きく増えたカテゴリ
  const cur = byCategory(inMonth(txs, ym));
  const prev = byCategory(inMonth(txs, prevMonthKey(ym)));
  Object.entries(cur).forEach(([id, v]) => {
    const p = prev[id] ?? 0;
    if (p >= 3000 && v >= p * 1.5) {
      signals.push({
        kind: 'category_jump',
        title: `${categoryName(id)}が前月の${(v / p).toFixed(1)}倍`,
        detail: `前月${p.toLocaleString()}円 → 今月${v.toLocaleString()}円`,
        amount: v - p,
      });
    }
  });

  return signals.sort((a, b) => b.amount - a.amount);
}
