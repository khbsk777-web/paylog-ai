// 楽天ペイ・PayPay アプリの「履歴」画面のスクリーンショットを、AIに読み取ってもらう
// ・AIには「日付・お店・金額」と、画面に出ている「利用金額合計」だけを答えてもらう
// ・読み取った金額の合計と、画面の合計が一致するかを確かめる（読み間違いの発見）
import type { Service, TxDraft } from './types';

export interface ShotItem {
  date: string; // YYYY-MM-DD
  merchant: string;
  amount: number;
  refund?: boolean;
}
export interface ShotResult {
  items: ShotItem[];
  /** 画面に表示されている「利用金額合計」（無ければ null） */
  total: number | null;
}

export const SHOT_MEMO = '履歴のスクショから読み取り';

export function shotPrompt(service: Service): string {
  const name = service === 'rakuten' ? '楽天ペイ' : 'PayPay';
  return `添付は${name}アプリの「履歴」画面のスクリーンショットです（複数枚のことがあります）。
画面に見えている支払いを1件ずつ読み取り、次のJSONだけを返してください。説明文は不要です。
{"items":[{"date":"YYYY-MM-DD","merchant":"お店の名前（画面のとおり）","amount":数字,"refund":true/false}],"total":画面の「利用金額合計」の数字（無ければ null）}
ルール：
- 金額は「¥」「,」を外した整数。返金・取消・キャンセルは refund を true にする。
- 同じ支払いが複数の画像に写っている場合は1件だけにする（日付・お店・金額が同じで、同じ位置にあるもの）。
- チャージ・ポイント獲得・送金の受け取りは支払いではないので入れない。
- 読めない行は入れない。推測で作らない。`;
}

const okDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00+09:00`));

/** AIの答えを確かめて、取引の下書きに変える */
export function shotToDrafts(raw: unknown, service: Service): { drafts: TxDraft[]; sum: number; total: number | null; matches: boolean | null } {
  const r = (raw ?? {}) as Partial<ShotResult>;
  const items = (Array.isArray(r.items) ? r.items : []).filter(
    (x): x is ShotItem =>
      !!x && typeof x.date === 'string' && okDate(x.date) && typeof x.merchant === 'string' && Number.isFinite(Number(x.amount)) && Number(x.amount) > 0,
  );
  // 同じ日の何件目か（同じ店・同じ金額の支払いが同じ日に2回あっても、別の支払いとして残すため）
  const perDay = new Map<string, number>();
  const drafts: TxDraft[] = items.map((x) => {
    const n = perDay.get(x.date) ?? 0;
    perDay.set(x.date, n + 1);
    const amount = Math.round(Number(x.amount));
    return {
      service,
      occurredAt: `${x.date}T12:${String(Math.min(n, 59)).padStart(2, '0')}:00+09:00`,
      merchant: x.merchant.normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 80) || '不明',
      amount,
      direction: x.refund ? 'refund' : 'payment',
      status: 'confirmed',
      source: 'manual',
      memo: SHOT_MEMO,
      needsReview: false,
    };
  });
  const sum = drafts.reduce((a, d) => a + (d.direction === 'refund' ? -d.amount : d.amount), 0);
  const total = typeof r.total === 'number' && Number.isFinite(r.total) ? Math.round(r.total) : null;
  return { drafts, sum, total, matches: total == null ? null : total === sum };
}
