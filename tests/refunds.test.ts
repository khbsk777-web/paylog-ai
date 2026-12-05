// 取消（返金）と元の支払いの対応づけ
import { describe, expect, it } from 'vitest';
import { makeDedupeKey } from '../src/lib/core/dedupe';
import { total } from '../src/lib/core/stats';
import type { Transaction } from '../src/lib/core/types';
import { ORPHAN_REFUND_MEMO, pairRefunds } from '../src/lib/importer';

const tx = (id: string, direction: 'payment' | 'refund', slip: string, amount = 500, extra: Partial<Transaction> = {}): Transaction => {
  const b = { id, service: 'rakuten' as const, occurredAt: '2026-11-10T12:00:00+09:00', merchant: '店', amount, direction,
    status: 'confirmed' as const, categoryId: 'other', source: 'email' as const, externalId: slip, ...extra };
  return { ...b, dedupeKey: makeDedupeKey(b) };
};

describe('取消（返金）の扱い', () => {
  it('元の支払いがある取消は、差し引いて合計0円', () => {
    const { ready } = pairRefunds([tx('p', 'payment', 'S1'), tx('r', 'refund', 'S1')], []);
    expect(total(ready)).toBe(0);
  });
  it('元の支払いが既に登録済みでも対応づける', () => {
    const { ready } = pairRefunds([tx('r', 'refund', 'S1')], [tx('p', 'payment', 'S1')]);
    expect(ready[0].status).toBe('confirmed');
  });
  it('元の支払いがない取消は集計に入れず、要確認にする（合計がマイナスにならない）', () => {
    const { ready } = pairRefunds([tx('p2', 'payment', 'S2', 300), tx('r', 'refund', 'S9', 4554)], []);
    expect(ready[1]).toMatchObject({ status: 'cancelled', needsReview: true, memo: ORPHAN_REFUND_MEMO });
    expect(total(ready)).toBe(300);
  });
  it('あとから元の支払いが届いたら、取消を集計に戻す', () => {
    const orphan = tx('r', 'refund', 'S9', 4554, { status: 'cancelled', needsReview: true, memo: ORPHAN_REFUND_MEMO });
    const { reviveRefundIds } = pairRefunds([tx('p', 'payment', 'S9', 4554)], [orphan]);
    expect(reviveRefundIds).toEqual(['r']);
  });
});

describe('PayPay の返金', () => {
  it('PayPayの返金は取引番号が支払いと違っても、そのまま差し引く', () => {
    const pay = { ...tx('p', 'payment', 'T101', 398), service: 'paypay' as const };
    const ref = { ...tx('r', 'refund', 'T107', 398), service: 'paypay' as const };
    const { ready } = pairRefunds([pay, ref], []);
    expect(ready[1].status).toBe('confirmed');
    expect(total(ready)).toBe(0);
  });
});
