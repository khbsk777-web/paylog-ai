import { describe, expect, it } from 'vitest';
import { mailsToRows } from '../src/lib/core/ingest';
import fx from './fixtures/rakuten-mails.json';

const relay = (from: string, to: string) => ({ id: 'r', subject: 'PAYLOG PayPay通知', from, to: [to], date: '2026-12-05T01:20:00Z', body: 'ローソン篠栗駅前店で540円の支払いが完了しました' });

describe('Googleスクリプトからの取り込み', () => {
  it('自分宛ての中継メールはPayPayの仮登録になる', () => {
    const { rows } = mailsToRows([relay('Me <me@x.com>', 'me@x.com')]);
    expect(rows[0]).toMatchObject({ service: 'paypay', amount: 540, status: 'pending', source: 'notification', category_id: 'convenience' });
  });
  it('他人からの中継メールは捨てる', () => {
    expect(mailsToRows([relay('bad@evil.com', 'me@x.com')]).rows).toHaveLength(0);
  });
  it('楽天ペイのメール：DKIMがpassなら通常、なければ要確認', () => {
    const base = { id: 'k', subject: 'お支払い完了のお知らせ【楽天ペイアプリ】', from: 'no-reply@pay.rakuten.co.jp', to: ['me@x.com'], date: '2026-11-26T04:41:26Z', body: (fx as any).new_pay as string };
    const ok = mailsToRows([{ ...base, dkim: 'pass' }]).rows[0];
    const ng = mailsToRows([{ ...base, dkim: 'none' }]).rows[0];
    expect(ok.service).toBe('rakuten');
    expect(ok.dedupe_key).toBe(ng.dedupe_key);
    expect(ng.needs_review).toBe(true);
  });
  it('関係ないメールは数えるだけ', () => {
    expect(mailsToRows([{ id: 'z', subject: 'hi', from: 'a@b.com', to: ['me@x.com'], date: '2026-12-01T00:00:00Z', body: 'x' }])).toEqual({ rows: [], unreadable: 1 });
  });
});

import { buildGasScript } from '../src/lib/gasScript';
describe('Googleスクリプトの本文', () => {
  it('合言葉とURLが入り、JavaScriptとして読める', () => {
    const s = buildGasScript('plg_' + 'a'.repeat(64), 'https://x.supabase.co/');
    expect(s).toContain("PAYLOG_TOKEN = 'plg_aaaa");
    expect(s).toContain("'https://x.supabase.co/functions/v1/gmail-ingest'");
    expect(() => new Function(s)).not.toThrow();
  });
});

import { readFileSync } from 'node:fs';
describe('オンライン決済メール（Googleスクリプト経由）', () => {
  it('注文受付メールを楽天ペイとして登録する', () => {
    const body = readFileSync(new URL('./fixtures/rakuten-online.html', import.meta.url), 'utf8');
    const { rows } = mailsToRows([{ id: 'o1', subject: '楽天ペイ 注文受付（自動配信メール）', from: '楽天ペイ <order@mail.checkout.rakuten.co.jp>', to: ['me@x.com'], date: '2026-12-05T02:55:32Z', body, dkim: 'pass' }]);
    expect(rows[0]).toMatchObject({ service: 'rakuten', amount: 470, merchant: 'hottomotto', category_id: 'cafe', needs_review: false, external_id: 'online:ch_6GY16XR0XCK' });
  });
});

describe('楽天ペイの通知中継（Googleスクリプト経由）', () => {
  it('自分宛ての「PAYLOG 楽天ペイ通知」を楽天ペイの仮登録にする', () => {
    const { rows } = mailsToRows([{ id: 'k', subject: 'PAYLOG 楽天ペイ通知', from: 'me@x.com', to: ['me@x.com'], date: '2026-12-05T03:00:00Z', body: 'ささぐり薬局で1,440円のお支払いが完了しました' }]);
    expect(rows[0]).toMatchObject({ service: 'rakuten', amount: 1440, status: 'pending' });
  });
});
