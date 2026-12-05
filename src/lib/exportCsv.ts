import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { isClaudeHost, saveFile } from './claudeHost';
import { categoryById } from './core/categories';
import type { Transaction } from './core/types';
import { SERVICE_STYLE } from './theme';

const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function toCsv(txs: Transaction[]): string {
  const head = ['日時', 'サービス', '店名', '金額', '種類', '状態', 'カテゴリ', '取得元', '取引番号', 'メモ'];
  const rows = txs.map((t) => [
    new Date(t.occurredAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }),
    SERVICE_STYLE[t.service].label,
    t.merchant,
    String(t.amount),
    t.direction === 'refund' ? '返金' : '支払い',
    { confirmed: '確定', pending: '仮登録', cancelled: '取消' }[t.status],
    categoryById(t.categoryId).name,
    t.source,
    t.externalId ?? '',
    t.memo ?? '',
  ]);
  return '﻿' + [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
}

/** 全データをCSVで書き出して共有メニューを開く */
/** 戻り値：画面に出すメッセージ（なければ空） */
export async function shareCsv(txs: Transaction[]): Promise<string> {
  const text = toCsv(txs);
  const name = `paylog-${new Date().toISOString().slice(0, 10)}.csv`;
  if (Platform.OS === 'web' && isClaudeHost()) {
    const r = await saveFile(name, text);
    if (r === 'saved') return `${txs.length}件のデータを ${name} として保存しました。`;
    if (r === 'declined') return '保存をキャンセルしました。';
  }
  if (Platform.OS === 'web') {
    // ダウンロードが禁止されている環境もあるので、クリップボードへのコピーも行う
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = false;
    }
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      a.download = name;
      a.click();
    } catch {
      /* ダウンロード不可 */
    }
    return copied
      ? `${txs.length}件のデータをCSV形式でクリップボードにコピーしました（ダウンロードできる環境ではファイルも保存されます）。`
      : 'ダウンロードを開始しました。保存されない場合は、アプリ版で書き出してください。';
  }
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(text);
  await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: 'PAYLOGのデータを書き出し' });
  return '';
}
