-- PAYLOG AI 初期データベース
-- 方針：すべてのテーブルで RLS（行レベルセキュリティ）を有効にし、
--       「ログインしている本人のデータだけ」読める・書けるようにする。


-- ユーザー設定 -------------------------------------------------------------
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  ai_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- カテゴリ（共通カテゴリはアプリ側に定義。ユーザー独自カテゴリだけここに保存）
create table public.categories (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  color text not null default '#B8BEC6',
  primary key (user_id, id)
);

-- 取引 ---------------------------------------------------------------------
create type public.pay_service as enum ('paypay', 'rakuten');
create type public.tx_direction as enum ('payment', 'refund');
create type public.tx_status as enum ('confirmed', 'pending', 'cancelled');
create type public.tx_source as enum ('csv', 'email', 'notification', 'manual');

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  service public.pay_service not null,
  occurred_at timestamptz not null,
  merchant text not null check (char_length(merchant) <= 120),
  amount integer not null check (amount > 0 and amount < 100000000),
  direction public.tx_direction not null default 'payment',
  status public.tx_status not null default 'confirmed',
  category_id text not null default 'other',
  source public.tx_source not null,
  external_id text,
  dedupe_key text not null,
  memo text check (char_length(memo) <= 500),
  needs_review boolean not null default false,
  import_job_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 二重登録防止：同じ人の同じキーは1件だけ（アプリの判定をすり抜けてもDBで止める）
  unique (user_id, dedupe_key)
);
create index transactions_user_time on public.transactions (user_id, occurred_at desc);

-- 店名→カテゴリの学習ルール
create table public.merchant_rules (
  user_id uuid not null references auth.users(id) on delete cascade,
  merchant_key text not null,
  category_id text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, merchant_key)
);

-- 取り込みの記録（取り込みごと取り消せるようにする）
create table public.import_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('paypay_csv', 'rakuten_email', 'notification')),
  inserted_count integer not null default 0,
  duplicate_count integer not null default 0,
  skipped_count integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.transactions
  add constraint transactions_import_job_fk foreign key (import_job_id)
  references public.import_jobs(id) on delete set null;

-- 楽天ペイ転送用の専用アドレス（推測されにくいランダム文字列）
create table public.inbound_addresses (
  user_id uuid primary key references auth.users(id) on delete cascade,
  local_part text not null unique default ('r-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)),
  forwarding_code text,           -- Gmailの転送確認コード（表示用・1回きり）
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 読み取れなかったメール（本文は保存しない。理由と件名だけ）
create table public.review_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text check (char_length(subject) <= 200),
  reason text not null,
  received_at timestamptz not null default now()
);

-- AIの分析結果（月ごと）
create table public.ai_insights (
  user_id uuid not null references auth.users(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  content jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, month)
);

-- 重要操作の記録（本人は読むだけ。書き込みはサーバー側のみ）
create table public.audit_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  created_at timestamptz not null default now()
);

-- RLS -----------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.categories        enable row level security;
alter table public.transactions      enable row level security;
alter table public.merchant_rules    enable row level security;
alter table public.import_jobs       enable row level security;
alter table public.inbound_addresses enable row level security;
alter table public.review_queue      enable row level security;
alter table public.ai_insights       enable row level security;
alter table public.audit_logs        enable row level security;

-- 本人のみ全操作OK
create policy own_profiles on public.profiles for all
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_categories on public.categories for all
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_transactions on public.transactions for all
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_rules on public.merchant_rules for all
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_jobs on public.import_jobs for all
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own_review on public.review_queue for select using (user_id = (select auth.uid()));
create policy own_review_delete on public.review_queue for delete using (user_id = (select auth.uid()));

-- 本人は読むだけ（作成・変更はサーバー側の関数で行う）
create policy read_inbound on public.inbound_addresses for select using (user_id = (select auth.uid()));
create policy read_insights on public.ai_insights for select using (user_id = (select auth.uid()));
create policy read_audit on public.audit_logs for select using (user_id = (select auth.uid()));

-- 新規登録時に profiles と専用アドレスを自動作成 -------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id) values (new.id);
  insert into public.inbound_addresses (user_id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 二段階認証（AAL2）を済ませた時だけ実行できる重要操作 ----------------------
create or replace function public.require_aal2() returns void
language plpgsql stable set search_path = public as $$
begin
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'この操作には二段階認証が必要です' using errcode = '42501';
  end if;
end $$;

-- 転送用アドレスの再発行（漏れた時用）
create or replace function public.rotate_inbound_address() returns text
language plpgsql security definer set search_path = public as $$
declare new_local text;
begin
  perform public.require_aal2();
  update public.inbound_addresses
     set local_part = 'r-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18), forwarding_code = null
   where user_id = (select auth.uid())
  returning local_part into new_local;
  insert into public.audit_logs (user_id, action) values (auth.uid(), 'rotate_inbound_address');
  return new_local;
end $$;

-- 全データ削除（アカウントごと）
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  perform public.require_aal2();
  delete from auth.users where id = auth.uid(); -- on delete cascade で全テーブルから消える
end $$;

revoke all on function public.rotate_inbound_address() from public, anon;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.rotate_inbound_address() to authenticated;
grant execute on function public.delete_my_account() to authenticated;

-- updated_at 自動更新
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = public as $$ begin new.updated_at = now(); return new; end $$;
create trigger transactions_touch before update on public.transactions
  for each row execute function public.touch_updated_at();

-- 外部キー・よく使う絞り込み用のインデックス
create index transactions_import_job on public.transactions (import_job_id);
create index import_jobs_user on public.import_jobs (user_id, created_at desc);
create index review_queue_user on public.review_queue (user_id, received_at desc);
create index audit_logs_user on public.audit_logs (user_id, created_at desc);

-- トリガー用の関数は直接呼べないようにする
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.require_aal2() from public, anon;
