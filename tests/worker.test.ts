// メール受信Workerのテスト（Supabaseへの通信はニセモノに差し替え）
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { hasRakutenDkimPass } from '../workers/rakuten-mail/src/index';

const LOCAL = 'r-0123456789abcdef01';

function rawMail(from: string, subject: string, body: string) {
  return [
    `From: ${from}`,
    `To: ${LOCAL}@in.example.com`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(body).toString('base64'),
  ].join('\r\n');
}

function message(raw: string, headers: Record<string, string>) {
  const bytes = new TextEncoder().encode(raw);
  return {
    from: 'x@example.com',
    to: `${LOCAL}@in.example.com`,
    headers: new Headers(headers),
    raw: new Response(bytes).body!,
    rawSize: bytes.length,
    setReject: vi.fn(),
  };
}

const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'secret' };

function mockSupabase() {
  const calls: { method: string; url: string; body?: any }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes('inbound_addresses?local_part')) return new Response(JSON.stringify([{ user_id: 'U1' }]));
    if (url.includes('merchant_rules')) return new Response('[]');
    return new Response('', { status: 201 });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const BODY = 'ご利用日時：2026/11/20 19:42\n伝票番号：ABC123\nご利用店舗：ローソン 篠栗駅前店\n決済総額：¥1,080\n楽天ペイ';
const DKIM_OK = { 'arc-authentication-results': 'i=1; mx.google.com; dkim=pass header.i=@mail.rakuten.co.jp header.s=s1' };

describe('楽天ペイ メール受信Worker', () => {
  it('署名つきの正しいメールを登録する', async () => {
    const calls = mockSupabase();
    await worker.email(message(rawMail('楽天ペイ <no-reply@mail.rakuten.co.jp>', '【楽天ペイ】ご利用内容確認メール', BODY), DKIM_OK) as any, env);
    const insert = calls.find((c) => c.url.includes('transactions'));
    expect(insert?.body).toMatchObject({ user_id: 'U1', amount: 1080, merchant: 'ローソン 篠栗駅前店', category_id: 'convenience', external_id: 'ABC123' });
  });
  it('署名がないメールは登録せず「要確認」へ', async () => {
    const calls = mockSupabase();
    await worker.email(message(rawMail('no-reply@mail.rakuten.co.jp', '【楽天ペイ】ご利用内容確認メール', BODY), {}) as any, env);
    expect(calls.some((c) => c.url.includes('transactions'))).toBe(false);
    expect(calls.find((c) => c.url.includes('review_queue'))?.body.reason).toContain('電子署名');
  });
  it('なりすましドメインは拒否', async () => {
    const calls = mockSupabase();
    await worker.email(message(rawMail('pay@rakuten.co.jp.evil.com', '楽天ペイ', BODY), DKIM_OK) as any, env);
    expect(calls.some((c) => c.url.includes('transactions'))).toBe(false);
  });
  it('Gmailの転送確認コードを保存', async () => {
    const calls = mockSupabase();
    await worker.email(message(rawMail('forwarding-noreply@google.com', '(#123456789) Gmail の転送の確認', '確認コード: 123456789'), {}) as any, env);
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ forwarding_code: '123456789' });
  });
  it('知らないアドレスは受け取り拒否', async () => {
    mockSupabase();
    const m = message(rawMail('a@b.c', 's', 'b'), {});
    m.to = 'admin@in.example.com';
    await worker.email(m as any, env);
    expect(m.setReject).toHaveBeenCalled();
  });
  it('DKIM判定', () => {
    expect(hasRakutenDkimPass(new Headers({ 'authentication-results': 'dkim=pass header.d=evil.com' }))).toBe(false);
  });
});
