-- Googleの自動スクリプト（Apps Script）から支払いメールを受け取るための「取り込み用の合言葉（トークン）」
-- ・合言葉そのものは保存しない（SHA-256のハッシュだけ保存）。漏れたら再発行で古いものは無効
-- ・発行には二段階認証（aal2）が必要
-- ・使いすぎ防止：10分あたり30回まで

create table public.ingest_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  window_start timestamptz not null default now(),
  window_count integer not null default 0
);
alter table public.ingest_tokens enable row level security;
create policy ingest_tokens_select_own on public.ingest_tokens
  for select to authenticated using (user_id = (select auth.uid()));
-- ハッシュ列はアプリからも見せない（必要な列だけ読める）
revoke all on public.ingest_tokens from anon, authenticated;
grant select (user_id, created_at, last_used_at) on public.ingest_tokens to authenticated;

-- 発行・再発行（合言葉はこの1回だけ返す）
create or replace function public.rotate_ingest_token() returns text
language plpgsql security definer set search_path = public as $$
declare raw text;
begin
  perform public.require_aal2();
  raw := 'plg_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.ingest_tokens (user_id, token_hash)
       values ((select auth.uid()), encode(sha256(convert_to(raw, 'UTF8')), 'hex'))
  on conflict (user_id) do update
       set token_hash = excluded.token_hash, created_at = now(), last_used_at = null, window_count = 0, window_start = now();
  insert into public.audit_logs (user_id, action) values ((select auth.uid()), 'rotate_ingest_token');
  return raw;
end $$;

-- 停止（合言葉を無効にする）
create or replace function public.revoke_ingest_token() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.ingest_tokens where user_id = (select auth.uid());
  insert into public.audit_logs (user_id, action) values ((select auth.uid()), 'revoke_ingest_token');
end $$;

-- サーバー（Edge Function）専用：合言葉のハッシュから利用者を特定し、回数を数える
create or replace function public.ingest_auth(p_hash text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  update public.ingest_tokens
     set window_count = case when window_start < now() - interval '10 minutes' then 1 else window_count + 1 end,
         window_start = case when window_start < now() - interval '10 minutes' then now() else window_start end,
         last_used_at = now()
   where token_hash = p_hash
     and (window_start < now() - interval '10 minutes' or window_count < 30)
  returning user_id into uid;
  return uid;
end $$;

revoke all on function public.rotate_ingest_token() from public, anon;
revoke all on function public.revoke_ingest_token() from public, anon;
revoke all on function public.ingest_auth(text) from public, anon, authenticated;
grant execute on function public.rotate_ingest_token() to authenticated;
grant execute on function public.revoke_ingest_token() to authenticated;
grant execute on function public.ingest_auth(text) to service_role;
