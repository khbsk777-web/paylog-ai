import { describe, expect, it } from 'vitest';
import { shotToDrafts } from '../src/lib/core/screenshot';

describe('履歴スクショの読み取り結果', () => {
  it('合計を確かめ、取引の下書きにする（スクショの12月の例）', () => {
    const r = shotToDrafts({ total: 3058, items: [
      { date: '2026-12-05', merchant: 'セブン-イレブン　福岡長丘１丁目', amount: 572 },
      { date: '2026-12-03', merchant: 'ドラッグストアモリ　長丘店', amount: 729 },
      { date: '2026-12-02', merchant: 'ミスターマックス　Ｓｅｌｅｃｔ篠栗店', amount: 317 },
      { date: '2026-12-02', merchant: 'ささぐり薬局', amount: 1440 },
    ] }, 'rakuten');
    expect(r.sum).toBe(3058);
    expect(r.matches).toBe(true);
    expect(r.drafts).toHaveLength(4);
    expect(r.drafts[0]).toMatchObject({ service: 'rakuten', merchant: 'セブン-イレブン 福岡長丘1丁目', occurredAt: '2026-12-05T12:00:00+09:00', source: 'manual' });
    expect(r.drafts[3].occurredAt).toBe('2026-12-02T12:01:00+09:00');
  });
  it('おかしな行は捨て、合計が合わなければ知らせる', () => {
    const r = shotToDrafts({ total: 1000, items: [{ date: '12/5', merchant: 'x', amount: 1 }, { date: '2026-12-05', merchant: 'A', amount: '900' }] }, 'paypay');
    expect(r.drafts).toHaveLength(1);
    expect(r.matches).toBe(false);
  });
});
