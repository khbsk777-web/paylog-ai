// Googleの自動スクリプトから支払いメールを受け取り、取引として登録する
// 認証：ヘッダー x-paylog-token（合言葉）→ ハッシュで照合（ingest_auth）。ログイン不要の代わりに合言葉で守る
import { createClient } from 'npm:@supabase/supabase-js@2';
import { INGEST_LIMITS, INGEST_QUERY, mailsToRows, type IngestMail } from '../../../src/lib/core/ingest.ts';

const ORPHAN_REFUND_MEMO = '元の支払いが見つからないため、集計に含めていません'; // アプリ側（importer.ts）と同じ文
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const sha256 = async (s: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

Deno.serve(async (req) => {
  // スクリプトが探すメールの条件を配る（送信元が増えても、スクリプトの貼り直しが要らないように）
  if (req.method === 'GET') return json(200, { query: INGEST_QUERY });
  if (req.method !== 'POST') return json(405, { error: 'method' });
  const token = req.headers.get('x-paylog-token') ?? '';
  if (!/^plg_[0-9a-f]{64}$/.test(token)) return json(401, { error: 'token' });
  const raw = await req.text();
  if (raw.length > INGEST_LIMITS.maxMails * (INGEST_LIMITS.maxBody + 2000)) return json(413, { error: 'too_large' });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const { data: userId, error: authErr } = await db.rpc('ingest_auth', { p_hash: await sha256(token) });
  if (authErr) return json(500, { error: 'auth_failed' });
  if (!userId) return json(401, { error: 'token_or_rate_limit' });

  let mails: IngestMail[];
  try {
    const body = JSON.parse(raw);
    mails = (Array.isArray(body?.mails) ? body.mails : []).filter(
      (m: any) => m && typeof m.id === 'string' && typeof m.subject === 'string' && typeof m.from === 'string' && typeof m.body === 'string',
    );
  } catch {
    return json(400, { error: 'json' });
  }
  if (mails.length > INGEST_LIMITS.maxMails) return json(413, { error: 'too_many' });

  const { rows, unreadable } = mailsToRows(mails);
  if (rows.length === 0) return json(200, { inserted: 0, unreadable });

  const { data: ins, error } = await db
    .from('transactions')
    .upsert(rows.map((r) => ({ ...r, user_id: userId })), { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true })
    .select('id, service, direction, external_id');
  if (error) return json(500, { error: 'insert_failed' });

  // 楽天ペイの取消：元の支払いが無いものは集計から外して「要確認」に（マイナス合計を防ぐ）
  const refunds = (ins ?? []).filter((t) => t.service === 'rakuten' && t.direction === 'refund' && t.external_id);
  if (refunds.length) {
    const { data: paid } = await db
      .from('transactions')
      .select('external_id')
      .eq('user_id', userId)
      .eq('service', 'rakuten')
      .eq('direction', 'payment')
      .in('external_id', refunds.map((r) => r.external_id));
    const paidSet = new Set((paid ?? []).map((p) => p.external_id));
    const orphan = refunds.filter((r) => !paidSet.has(r.external_id)).map((r) => r.id);
    if (orphan.length)
      await db.from('transactions').update({ status: 'cancelled', needs_review: true, memo: ORPHAN_REFUND_MEMO }).in('id', orphan);
  }
  return json(200, { inserted: ins?.length ?? 0, duplicates: rows.length - (ins?.length ?? 0), unreadable });
});
