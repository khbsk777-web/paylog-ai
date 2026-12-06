// 通知の読み取り・仮登録→確定の置き換えのテスト（通知文はテスト用の架空の文面）
import { describe, expect, it } from 'vitest';
import { parsePaymentNotification } from '../src/lib/core/notification';
import { reconcilePending } from '../src/lib/core/reconcile';
import { makeDedupeKey } from '../src/lib/core/dedupe';
import type { Transaction } from '../src/lib/core/types';

const at = Date.parse('2026-11-20T10:42:30+09:00');
const n = (title: string, text: string, service = 'paypay') => ({ id: 'x', service, title, text, postedAt: at });

describe('支払い通知の読み取り', () => {
  it('「〇〇で〇円支払いました」を読む', () => {
    expect(parsePaymentNotification(n('PayPay', 'セブン-イレブン篠栗店で398円の支払いが完了しました'))).toMatchObject({
      merchant: 'セブン-イレブン篠栗店',
      amount: 398,
      status: 'pending',
      source: 'notification',
      occurredAt: '2026-11-20T10:42:30+09:00',
    });
  });
  it('「支払い先：〇〇」形式と全角数字', () => {
    const d = parsePaymentNotification(n('お支払い完了', '支払い先：ローソン 篠栗駅前店\n金額：１，０８０円', 'rakuten'));
    expect(d).toMatchObject({ service: 'rakuten', merchant: 'ローソン 篠栗駅前店', amount: 1080 });
  });
  it('店名がなければ「不明」で仮登録', () => {
    expect(parsePaymentNotification(n('PayPay', '1,200円のお支払いが完了しました'))?.merchant).toBe('不明');
  });
  it('返金は返金として', () => {
    expect(parsePaymentNotification(n('PayPay', 'すき家で1,200円の支払いが取り消されました'))?.direction).toBe('refund');
  });
  it('広告・チャージ・受け取りは登録しない', () => {
    expect(parsePaymentNotification(n('PayPay', '最大1,000円相当がもらえるキャンペーン！お支払いで当たる'))).toBeNull();
    expect(parsePaymentNotification(n('PayPay', '5,000円をチャージしました'))).toBeNull();
    expect(parsePaymentNotification(n('PayPay', '山田さんから500円を受け取りました'))).toBeNull();
    expect(parsePaymentNotification(n('他のアプリ', 'ローソンで398円の支払い', 'line'))).toBeNull();
  });
});

const tx = (p: Partial<Transaction>): Transaction => {
  const b = {
    id: p.id ?? 'p1',
    service: 'paypay' as const,
    occurredAt: '2026-11-20T10:42:30+09:00',
    merchant: '不明',
    amount: 398,
    direction: 'payment' as const,
    status: 'pending' as const,
    categoryId: 'other',
    source: 'notification' as const,
    ...p,
  };
  return { ...b, dedupeKey: makeDedupeKey(b) };
};

describe('仮登録 → 確定 の置き換え', () => {
  const csvRow = {
    service: 'paypay' as const,
    occurredAt: '2026-11-20T10:40:00+09:00',
    merchant: 'セブン-イレブン 篠栗店',
    amount: 398,
    direction: 'payment' as const,
    status: 'confirmed' as const,
    source: 'csv' as const,
    externalId: 'T1',
  };
  it('同じ金額・15分以内なら置き換える（店名が違っても）', () => {
    expect(reconcilePending([csvRow], [tx({})]).replacePendingIds).toEqual(['p1']);
  });
  it('ユーザーが直したカテゴリを引き継ぐ', () => {
    const r = reconcilePending([csvRow], [tx({ categoryId: 'food' })]);
    expect(r.inheritCategory.get(csvRow)).toBe('food');
  });
  it('金額が違う・時間が離れていれば置き換えない', () => {
    expect(reconcilePending([csvRow], [tx({ amount: 399 })]).replacePendingIds).toEqual([]);
    expect(reconcilePending([csvRow], [tx({ occurredAt: '2026-11-20T11:30:00+09:00' })]).replacePendingIds).toEqual([]);
  });
  it('同じ金額の買い物が2回あっても、1件ずつ別々に対応させる', () => {
    const second = { ...csvRow, occurredAt: '2026-11-20T10:44:00+09:00', externalId: 'T2' };
    const r = reconcilePending([csvRow, second], [tx({ id: 'p1' }), tx({ id: 'p2', occurredAt: '2026-11-20T10:45:00+09:00' })]);
    expect(r.replacePendingIds.sort()).toEqual(['p1', 'p2']);
  });
});

import { parseRelayMail, RELAY_SUBJECT } from '../src/lib/core/notification';
describe('iPhoneの通知中継メール', () => {
  it('ラベル付きの本文を読み、支払いとして仮登録する', () => {
    const raw = parseRelayMail(RELAY_SUBJECT, 'PAYLOG\nタイトル: PayPay\n本文: セブン-イレブン篠栗店で398円の支払いが完了しました', '2026-12-05T01:20:00Z', 'x1')!;
    expect(parsePaymentNotification(raw)).toMatchObject({ service: 'paypay', merchant: 'セブン-イレブン篠栗店', amount: 398, status: 'pending', occurredAt: '2026-12-05T10:20:00+09:00' });
  });
  it('ラベルが無くても本文全体から読む', () => {
    const raw = parseRelayMail('Fwd: ' + RELAY_SUBJECT, 'すき家で1,200円のお支払いが完了しました', '2026-12-05T03:00:00Z', 'x2')!;
    expect(parsePaymentNotification(raw)?.amount).toBe(1200);
  });
  it('件名が違うメール・広告の通知は登録しない', () => {
    expect(parseRelayMail('別の件名', '398円の支払い', '2026-12-05T03:00:00Z', 'x3')).toBeNull();
    const ad = parseRelayMail(RELAY_SUBJECT, '本文: 最大1,000円相当が当たるキャンペーン！お支払いで抽選', '2026-12-05T03:00:00Z', 'x4')!;
    expect(parsePaymentNotification(ad)).toBeNull();
  });
});

import { RELAY_SUBJECT_RAKUTEN } from '../src/lib/core/notification';
describe('楽天ペイの通知中継', () => {
  it('件名で楽天ペイと判定し、¥表記の金額も読む', () => {
    const raw = parseRelayMail(RELAY_SUBJECT_RAKUTEN, 'タイトル: 楽天ペイ\n本文: セブン-イレブン 福岡長丘1丁目で¥572のお支払いが完了しました', '2026-12-05T03:00:00Z', 'k1')!;
    expect(raw.service).toBe('rakuten');
    expect(parsePaymentNotification(raw)).toMatchObject({ service: 'rakuten', amount: 572, status: 'pending', merchant: '福岡長丘1丁目' });
  });
});
