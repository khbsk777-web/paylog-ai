// PayPay「取引履歴のダウンロード」CSVの読み取り
//
// ⚠️ 列名は実物のCSVで最終確認が必要です。
// 推測で1つの列名に決め打ちせず、「列名に含まれる言葉」で探す方式にしています。
// 必須の列（日付・金額）が見つからない場合は、勝手に読まずにエラーを返します。

import { parseCsv, parseJstDate, parseYen } from './csv';
import type { ParseResult, TxDraft } from './types';

const COLUMN_HINTS = {
  date: ['取引日', '日時', '利用日'],
  outAmount: ['出金金額', '支払金額', '支払い金額', '利用金額'],
  inAmount: ['入金金額'],
  content: ['取引内容', '種別'],
  merchant: ['取引先', '店舗', '加盟店', '利用先'],
  txId: ['取引番号', '取引ID'],
  method: ['取引方法', '支払い方法'],
} as const;

type ColKey = keyof typeof COLUMN_HINTS;

export function findColumns(header: string[]): Partial<Record<ColKey, number>> {
  const result: Partial<Record<ColKey, number>> = {};
  (Object.keys(COLUMN_HINTS) as ColKey[]).forEach((key) => {
    for (const hint of COLUMN_HINTS[key]) {
      const idx = header.findIndex((h) => h.replace(/\s/g, '').includes(hint));
      if (idx >= 0) {
        result[key] = idx;
        return;
      }
    }
  });
  return result;
}

/** 家計簿の「支出」に入れない取引（お金の移動であって消費ではないもの） */
const NOT_SPENDING = ['チャージ', '受け取り', '受取', '出金', 'ポイント運用', '残高'];

export function parsePaypayCsv(text: string): ParseResult {
  const rows = parseCsv(text);
  const out: ParseResult = { drafts: [], skipped: [], warnings: [] };
  if (rows.length === 0) {
    out.warnings.push('CSVが空です。');
    return out;
  }

  const headerIdx = rows.findIndex((r) => {
    const cols = findColumns(r);
    return cols.date !== undefined && (cols.outAmount !== undefined || cols.inAmount !== undefined);
  });
  if (headerIdx < 0) {
    out.warnings.push(
      'PayPayのCSVとして読めませんでした（「取引日」や「金額」の列が見つかりません）。PayPayアプリの「取引履歴のダウンロード」で作ったファイルか確認してください。',
    );
    return out;
  }

  const cols = findColumns(rows[headerIdx]);
  if (cols.merchant === undefined) out.warnings.push('「取引先」の列が見つからないため、店名は「不明」になります。');
  if (cols.txId === undefined)
    out.warnings.push('「取引番号」の列が見つからないため、日時・金額・店名で重複を判定します。');

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    const get = (k: ColKey) => (cols[k] !== undefined ? (r[cols[k]!] ?? '').trim() : '');

    const occurredAt = parseJstDate(get('date'));
    if (!occurredAt) {
      out.skipped.push({ line, reason: '日付が読めません' });
      continue;
    }
    const content = get('content');
    const outYen = parseYen(get('outAmount'));
    const inYen = parseYen(get('inAmount'));

    let direction: TxDraft['direction'];
    let amount: number;
    if (outYen && outYen > 0) {
      direction = 'payment';
      amount = outYen;
    } else if (inYen && inYen > 0) {
      // 入金のうち「返金」「取消」だけを家計簿の返金として扱う
      if (!/返金|取消|キャンセル/.test(content)) {
        out.skipped.push({ line, reason: `支出ではない入金（${content || '内容不明'}）` });
        continue;
      }
      direction = 'refund';
      amount = inYen;
    } else {
      out.skipped.push({ line, reason: '金額が0または読めません' });
      continue;
    }

    if (direction === 'payment' && NOT_SPENDING.some((w) => content.includes(w))) {
      out.skipped.push({ line, reason: `支出ではない取引（${content}）` });
      continue;
    }

    const merchant = get('merchant') || '不明';
    const knownContent = content === '' || /支払|返金|取消|送金|送る/.test(content);
    out.drafts.push({
      service: 'paypay',
      occurredAt,
      merchant,
      amount,
      direction,
      status: 'confirmed',
      source: 'csv',
      externalId: get('txId') || undefined,
      needsReview: !knownContent || merchant === '不明',
    });
  }
  return out;
}
