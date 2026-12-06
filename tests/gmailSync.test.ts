// Gmail 自動取り込みのテスト（Gmail はニセモノ。本文は実物の書式を伏せ字にしたもの）
import { describe, expect, it, vi } from 'vitest';
// スマホ用の部品（React Native）はテスト環境では読めないので、ここでは使わない部分を差し替える
vi.mock('../src/lib/ai', () => ({ aiCategorize: async () => ({}) }));
vi.mock('../src/lib/importer', () => ({}));
import { buildQuery, fetchRakutenFromGmail, gmailErrorFrom, pickMessages } from '../src/lib/gmailSync';
import mails from './fixtures/rakuten-mails.json';

const box = [
  { id: 'm1', subject: '楽天ペイアプリご利用内容確認メール', sender: 'no-reply@pay.rakuten.co.jp', body: mails.old_pay },
  { id: 'm2', subject: '楽天ペイお支払い完了のお知らせ【楽天ペイアプリ】', sender: 'no-reply@pay.rakuten.co.jp', body: mails.new_pay },
  { id: 'm3', subject: '楽天ペイお支払い取消のお知らせ【楽天ペイアプリ】', sender: 'no-reply@pay.rakuten.co.jp', body: mails.new_cancel },
  { id: 'm4', subject: '【楽天ペイ】キャンペーンのお知らせ', sender: 'no-reply@pay.rakuten.co.jp', body: '最大1000ポイント' },
  { id: 'm5', subject: '楽天ペイアプリご利用内容確認メール', sender: 'fake@evil.example', body: mails.old_pay },
];

function fakeMcp(opts: { pageSize?: number; fail?: string } = {}) {
  const calls: { tool: string; input: any }[] = [];
  return {
    calls,
    async callTool(server: string, tool: string, input: any) {
      calls.push({ tool, input });
      if (server !== 'Gmail') throw { code: 'server_not_connected' };
      if (opts.fail) throw { code: opts.fail };
      if (tool === 'search_threads') {
        const size = opts.pageSize ?? 50;
        const start = input.pageToken ? Number(input.pageToken) : 0;
        const slice = box.slice(start, start + size);
        const next = start + size < box.length ? String(start + size) : undefined;
        return { payload: { threads: slice.map((m) => ({ id: 't' + m.id, messages: [{ id: m.id, subject: m.subject, sender: m.sender }] })), nextPageToken: next } };
      }
      if (tool === 'get_message') {
        const m = box.find((x) => x.id === input.messageId)!;
        return { payload: { id: m.id, subject: m.subject, sender: m.sender, plaintextBody: m.body } };
      }
      throw { code: 'not_in_manifest' };
    },
  };
}

describe('Gmail 自動取り込み', () => {
  it('検索条件：楽天ペイの送信元・前日以降（日本時間）', () => {
    expect(buildQuery(new Date('2026-12-05T00:30:00+09:00'))).toBe('(from:no-reply@pay.rakuten.co.jp OR from:order@mail.checkout.rakuten.co.jp) after:2026/12/04');
  });

  it('楽天ペイの支払い・取消メールだけを選ぶ（キャンペーン・なりすましは除外）', () => {
    const picked = pickMessages({ threads: box.map((m) => ({ messages: [m] })) }).map((m) => m.id);
    expect(picked).toEqual(['m1', 'm2', 'm3']);
  });

  it('メールを読んで取り込み候補にする（ページをまたいでも全部）', async () => {
    const mcp = fakeMcp({ pageSize: 2 });
    const r = await fetchRakutenFromGmail(mcp, new Date('2026-01-01'), new Set());
    expect(r.drafts.map((d) => [d.amount, d.direction]).sort()).toEqual([[100, 'payment'], [4554, 'refund'], [533, 'payment']]);
    expect(r.readIds.sort()).toEqual(['m1', 'm2', 'm3']);
    expect(mcp.calls.filter((c) => c.tool === 'get_message')).toHaveLength(3);
  });

  it('一度読んだメールは読みに行かない', async () => {
    const mcp = fakeMcp();
    const r = await fetchRakutenFromGmail(mcp, new Date('2026-01-01'), new Set(['m1', 'm2']));
    expect(r.readIds).toEqual(['m3']);
    expect(mcp.calls.filter((c) => c.tool === 'get_message')).toHaveLength(1);
  });

  it('Gmail の状態ごとに分かりやすいメッセージ', async () => {
    await expect(fetchRakutenFromGmail(fakeMcp({ fail: 'needs_reauth' }), new Date(), new Set())).rejects.toMatchObject({ kind: 'reauth' });
    expect(gmailErrorFrom({ code: 'server_not_connected' }).kind).toBe('not_connected');
    expect(gmailErrorFrom({ code: 'approval_required' }).kind).toBe('not_allowed');
    expect(gmailErrorFrom({ code: 'what' }).kind).toBe('failed');
  });
});

import { isSelfSent } from '../src/lib/gmailSync';
describe('iPhoneからのPayPay通知中継メール', () => {
  function relayMcp(sender: string) {
    const mail = { id: 'r1', subject: 'PAYLOG PayPay通知', sender, toRecipients: ['me@example.com'], date: '2026-12-05T01:20:00Z',
      plaintextBody: 'PAYLOG\nタイトル: PayPay\n本文: ローソン篠栗駅前店で540円の支払いが完了しました' };
    return {
      async callTool(_s: string, tool: string, input: any) {
        if (tool === 'search_threads') return { payload: { threads: input.query.includes('PAYLOG') ? [{ id: 't', messages: [mail] }] : [] } };
        return { payload: mail };
      },
    };
  }
  it('自分宛ての中継メールをPayPayの仮登録にする', async () => {
    const r = await fetchRakutenFromGmail(relayMcp('Me <me@example.com>'), new Date('2026-12-01'), new Set());
    expect(r.drafts).toHaveLength(1);
    expect(r.drafts[0]).toMatchObject({ service: 'paypay', amount: 540, merchant: 'ローソン篠栗駅前店', status: 'pending', source: 'notification' });
  });
  it('他人から届いた同じ件名のメールは登録しない', async () => {
    const r = await fetchRakutenFromGmail(relayMcp('attacker@evil.example'), new Date('2026-12-01'), new Set());
    expect(r.drafts).toHaveLength(0);
    expect(r.readIds).toEqual(['r1']);
  });
  it('自分宛ての判定', () => {
    expect(isSelfSent({ sender: 'ME@example.com', toRecipients: ['me@example.com'] })).toBe(true);
    expect(isSelfSent({ sender: 'a@x.com', toRecipients: ['me@example.com'] })).toBe(false);
  });
});

describe('スレッドにまとまったメール', () => {
  it('検索結果に載らない古いメールも、スレッドを開いて取り込む', async () => {
    const body = (shop: string, slip: string, h: string) =>
      `楽天ペイアプリご利用内容\n▼ご利用日時\n2026/09/17(木) ${h}\n▼ご利用店舗\n${shop}\n▼決済総額\n¥100\n▼伝票番号\n${slip}\n▼お取引内容\n決済`;
    const m1 = { id: 'a1', subject: '楽天ペイお支払い完了のお知らせ【楽天ペイアプリ】', sender: 'no-reply@pay.rakuten.co.jp', plaintextBody: body('古い店', 'OLD0000001-260917115600-000-0001', '11:56') };
    const m2 = { id: 'a2', subject: m1.subject, sender: m1.sender, plaintextBody: body('新しい店', 'NEW0000001-260917125800-000-0002', '12:58') };
    const calls: string[] = [];
    const mcp = {
      async callTool(_s: string, tool: string, input: any) {
        calls.push(tool);
        if (tool === 'search_threads')
          return { payload: { threads: input.query.includes('PAYLOG') ? [] : [{ id: 't1', messages: [{ id: 'a2', subject: m2.subject, sender: m2.sender }] }] } };
        if (tool === 'get_thread') return { payload: { id: 't1', messages: [m1, m2].map(({ id, subject, sender }) => ({ id, subject, sender })) } };
        return { payload: input.messageId === 'a1' ? m1 : m2 };
      },
    };
    const r = await fetchRakutenFromGmail(mcp, new Date('2026-09-01'), new Set());
    expect(r.drafts.map((d) => d.merchant).sort()).toEqual(['古い店', '新しい店']);
    expect(calls).toContain('get_thread');
  });
});
