// コア機能のテスト
// ※ ここのCSV・メールは「テスト用に作った架空のデータ」です。実物の書式は別途確認します。

import { describe, expect, it } from 'vitest';
import { parseCsv, parseJstDate, parseYen } from '../src/lib/core/csv';
import { parsePaypayCsv } from '../src/lib/core/paypayCsv';
import { isTrustedRakutenSender, parseRakutenMail } from '../src/lib/core/rakutenMail';
import { dedupe, makeDedupeKey, normalizeMerchant } from '../src/lib/core/dedupe';
import { categorizeByRules } from '../src/lib/core/categories';
import { compareWithPrevMonth, detectWaste, forecastMonthEnd, total } from '../src/lib/core/stats';
import type { Transaction } from '../src/lib/core/types';

describe('CSVの基本', () => {
  it('クォート・カンマ入り・BOMを正しく読む', () => {
    const rows = parseCsv('﻿a,b\n"x,1","He said ""hi"""\r\n');
    expect(rows).toEqual([['a', 'b'], ['x,1', 'He said "hi"']]);
  });
  it('金額を読む', () => {
    expect(parseYen('1,234')).toBe(1234);
    expect(parseYen('¥１，５００円'.replace('，', ','))).toBe(1500);
    expect(parseYen('-')).toBeNull();
  });
  it('日付を日本時間で読む', () => {
    expect(parseJstDate('2026/11/27 08:05:09')).toBe('2026-11-27T08:05:09+09:00');
    expect(parseJstDate('2026年11月3日(火) 9時7分')).toBe('2026-11-03T09:07:00+09:00');
    expect(parseJstDate('あいう')).toBeNull();
  });
});

const PAYPAY_SAMPLE = [
  '取引日,出金金額（円）,入金金額（円）,海外出金金額,通貨,変換レート（円）,利用国,取引内容,取引先,取引方法,支払い区分,利用者,取引番号',
  '2026/11/01 10:00:00,450,-,-,-,-,-,支払い,セブン-イレブン 篠栗店,PayPay残高,-,-,0001',
  '2026/11/02 12:30:00,1,200,-,-,-,-,-,支払い,すき家,PayPay残高,-,-,0002',
  '2026/11/03 09:00:00,-,5000,-,-,-,-,チャージ,銀行,銀行口座,-,-,0003',
  '2026/11/04 18:00:00,-,450,-,-,-,-,返金,セブン-イレブン 篠栗店,PayPay残高,-,-,0004',
].join('\n');

describe('PayPay CSV', () => {
  it('支払い・返金を取り込み、チャージは除外する', () => {
    // 3桁区切りの金額はCSVの決まりどおり "1,200" とクォートされる想定
    const r = parsePaypayCsv(PAYPAY_SAMPLE.replace('1,200', '"1,200"'));
    expect(r.drafts.map((d) => [d.amount, d.direction, d.merchant])).toEqual([
      [450, 'payment', 'セブン-イレブン 篠栗店'],
      [1200, 'payment', 'すき家'],
      [450, 'refund', 'セブン-イレブン 篠栗店'],
    ]);
    expect(r.skipped).toHaveLength(1);
    expect(r.drafts[0].externalId).toBe('0001');
  });
  it('PayPayのCSVでなければ読まずに警告', () => {
    const r = parsePaypayCsv('名前,住所\n山田,東京');
    expect(r.drafts).toHaveLength(0);
    expect(r.warnings[0]).toContain('読めませんでした');
  });
});

const RAKUTEN_MAIL = `楽天ペイ ご利用内容確認

いつも楽天ペイをご利用いただきありがとうございます。

ご利用日時：2026/11/20 19:42
伝票番号：ABC123456
ご利用店舗：ローソン 篠栗駅前店
決済総額：¥ 1,080
`;

describe('楽天ペイ メール', () => {
  it('日時・店舗・金額・伝票番号を読む', () => {
    const { draft } = parseRakutenMail('【楽天ペイ】ご利用内容確認メール', RAKUTEN_MAIL);
    expect(draft).toMatchObject({
      service: 'rakuten',
      occurredAt: '2026-11-20T19:42:00+09:00',
      merchant: 'ローソン 篠栗駅前店',
      amount: 1080,
      externalId: 'ABC123456',
      direction: 'payment',
    });
  });
  it('HTMLの表形式でも読む', () => {
    const html = '<table><tr><th>ご利用日時</th><td>2026/11/21 08:00</td></tr><tr><th>決済総額</th><td>500円</td></tr></table><p>楽天ペイ</p>';
    expect(parseRakutenMail('ご利用内容確認', html).draft?.amount).toBe(500);
  });
  it('取消メールは返金として扱う', () => {
    expect(parseRakutenMail('【楽天ペイ】お支払い取消のお知らせ', RAKUTEN_MAIL).draft?.direction).toBe('refund');
  });
  it('金額がないメールは登録しない', () => {
    expect(parseRakutenMail('楽天ペイ', 'ご利用日時：2026/11/20 19:42').reason).toContain('金額');
  });
  it('送信元ドメインを確認する', () => {
    expect(isTrustedRakutenSender('no-reply@mail.rakuten.co.jp')).toBe(true);
    expect(isTrustedRakutenSender('fake@rakuten.co.jp.evil.com')).toBe(false);
  });
});

const tx = (p: Partial<Transaction>): Transaction => {
  const base = {
    id: Math.random().toString(36).slice(2),
    service: 'paypay' as const,
    occurredAt: '2026-11-10T12:00:00+09:00',
    merchant: '店',
    amount: 1000,
    direction: 'payment' as const,
    status: 'confirmed' as const,
    categoryId: 'other',
    source: 'csv' as const,
    ...p,
  };
  return { ...base, dedupeKey: p.dedupeKey ?? makeDedupeKey(base) };
};

describe('二重登録防止', () => {
  it('同じCSVを2回入れても増えない', () => {
    const drafts = parsePaypayCsv(PAYPAY_SAMPLE.replace('1,200', '"1,200"')).drafts;
    const first = dedupe(drafts, []);
    expect(first.toInsert).toHaveLength(3);
    const existing = first.toInsert.map((d, i) => tx({ ...d, id: String(i) }));
    const second = dedupe(drafts, existing);
    expect(second.toInsert).toHaveLength(0);
    expect(second.duplicates).toHaveLength(3);
  });
  it('番号なしの通知と番号ありのCSVが同じ取引なら「重複かも」に回す', () => {
    const pending = tx({ status: 'pending', source: 'notification', merchant: 'すき家', amount: 1200, occurredAt: '2026-11-02T12:31:00+09:00' });
    const r = dedupe([{ ...pending, externalId: '0002', source: 'csv', status: 'confirmed', occurredAt: '2026-11-02T12:30:00+09:00' }], [pending]);
    expect(r.maybeDuplicates).toHaveLength(1);
  });
  it('番号が違えば同じ日・同じ金額・同じ店でも別の買い物として登録', () => {
    const a = { ...tx({ externalId: 'A' }) };
    const r = dedupe([{ ...a, externalId: 'B' }], [a]);
    expect(r.toInsert).toHaveLength(1);
  });
  it('店名のゆれを吸収', () => {
    expect(normalizeMerchant('セブン－イレブン　篠栗店')).toBe(normalizeMerchant('セブンイレブン篠栗店'));
  });
});

describe('カテゴリ分類', () => {
  it('辞書で分類し、ユーザーの学習ルールを優先', () => {
    expect(categorizeByRules('ローソン 篠栗駅前店', [], normalizeMerchant)).toBe('convenience');
    expect(categorizeByRules('ローソン 篠栗駅前店', [{ merchantKey: normalizeMerchant('ローソン 篠栗駅前店'), categoryId: 'food' }], normalizeMerchant)).toBe('food');
    expect(categorizeByRules('謎の店ABC', [], normalizeMerchant)).toBeNull();
  });
});

describe('集計と予測', () => {
  const txs = [
    tx({ occurredAt: '2026-10-05T12:00:00+09:00', amount: 30000 }),
    tx({ occurredAt: '2026-11-03T12:00:00+09:00', amount: 10000 }),
    tx({ occurredAt: '2026-11-08T12:00:00+09:00', amount: 5000 }),
    tx({ occurredAt: '2026-11-09T12:00:00+09:00', amount: 1000, direction: 'refund' }),
    tx({ occurredAt: '2026-11-09T13:00:00+09:00', amount: 9999, status: 'cancelled' }),
  ];
  it('返金は差し引き、取消は数えない', () => {
    expect(total(txs.filter((t) => t.occurredAt.startsWith('2026-11')))).toBe(14000);
  });
  it('前月と比較', () => {
    expect(compareWithPrevMonth(txs, '2026-11')).toMatchObject({ current: 14000, previous: 30000, diff: -16000 });
  });
  it('月末予測（10日時点で14,000円 → 30日分で42,000円）', () => {
    expect(forecastMonthEnd(txs, '2026-11', new Date('2026-11-10T12:00:00+09:00'))).toBe(42000);
  });
  it('少額の買い物の繰り返しを検出', () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      tx({ merchant: 'ローソン', amount: 300, occurredAt: `2026-11-${String(i + 1).padStart(2, '0')}T15:00:00+09:00` }),
    );
    const s = detectWaste(many, '2026-11', (id) => id);
    expect(s[0].kind).toBe('frequent_small');
    expect(s[0].amount).toBe(2700);
  });
});

// 実物の楽天ペイメール（氏名・電話番号を伏せたもの）での確認
import mails from './fixtures/rakuten-mails.json';
describe('楽天ペイ 実物メールの書式', () => {
  it('旧書式の支払い', () => {
    expect(parseRakutenMail('楽天ペイアプリご利用内容確認メール', mails.old_pay).draft).toMatchObject({
      occurredAt: '2026-05-14T10:27:00+09:00', merchant: '駅前通りパーキング', amount: 100,
      externalId: 'SMCC680001-260514102716-860-2614', direction: 'payment',
    });
  });
  it('旧書式の取消（返金扱い）', () => {
    expect(parseRakutenMail('楽天ペイアプリご利用内容確認メール（取消）', mails.old_cancel).draft).toMatchObject({
      occurredAt: '2026-01-04T09:40:00+09:00', merchant: 'セルフピュア篠栗', amount: 1500, direction: 'refund',
    });
  });
  it('新書式の支払い（▼ラベルの次の行に値）', () => {
    expect(parseRakutenMail('楽天ペイお支払い完了のお知らせ【楽天ペイアプリ】', mails.new_pay).draft).toMatchObject({
      occurredAt: '2026-10-26T13:41:00+09:00', merchant: 'ドラッグストアモリ　長丘店', amount: 533,
      externalId: 'NETS000302-261026134124-668-5747', direction: 'payment',
    });
  });
  it('新書式の取消', () => {
    expect(parseRakutenMail('楽天ペイお支払い取消のお知らせ【楽天ペイアプリ】', mails.new_cancel).draft).toMatchObject({
      amount: 4554, direction: 'refund', occurredAt: '2026-08-08T09:07:00+09:00', merchant: 'セルフピュア篠栗',
    });
  });
  it('「キャンペーン」の文字があっても支払いを取消と間違えない', () => {
    expect(parseRakutenMail('楽天ペイアプリご利用内容確認メール', mails.old_pay).draft?.direction).toBe('payment');
  });
});
