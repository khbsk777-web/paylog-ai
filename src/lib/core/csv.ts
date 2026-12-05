// 外部ライブラリなしのCSVパーサー（ダブルクォート・改行入りセル・BOMに対応）

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** "1,234" "¥1,234" "1,234円" "-" → 数値（読めなければ null） */
export function parseYen(raw: string | undefined): number | null {
  if (raw == null) return null;
  const s = raw.replace(/[¥￥円,\s　]/g, '').replace(/[０-９]/g, (d) =>
    String.fromCharCode(d.charCodeAt(0) - 0xfee0),
  );
  if (s === '' || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * "2026/11/27 12:34:56" "2026-11-27 12:34" "2026年11月27日 12時34分" → 日本時間のISO文字列
 */
export function parseJstDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
  const m = s.match(
    /(\d{4})[\/\-年.](\d{1,2})[\/\-月.](\d{1,2})日?(?:\s*\([^)]*\))?(?:[\sT]+(\d{1,2})[:時](\d{1,2})(?:[:分](\d{1,2}))?)?/,
  );
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', se = '0'] = m;
  const pad = (v: string) => v.padStart(2, '0');
  const iso = `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(se)}+09:00`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}
