-- 001_rules_questions_stats.sql
-- Additive, idempotent migration for TOEIC Trainer rules, questions, and per-question user stats.
-- Does NOT modify existing public.user_progress.

-- 1. Grammar rules catalog
create table if not exists public.rules (
  id text primary key,
  title text not null,
  tip text not null default '',
  full_html text not null default '',
  blocks jsonb not null default '[]'::jsonb,
  parts jsonb not null default '[]'::jsonb,
  question_count int not null default 0,
  sort_order int not null default 0,
  updated_at timestamptz not null default now()
);

-- 2. Normalized questions bank
create table if not exists public.questions (
  id text primary key,
  rule_id text not null references public.rules(id) on delete cascade,
  block_idx int not null default 0,
  position int not null default 0,
  sentence text not null,
  answer text not null,
  wrong_1 text not null,
  wrong_2 text not null,
  wrong_3 text not null,
  why_html text not null,
  updated_at timestamptz not null default now()
);

-- Composite index covers both (rule_id) FK lookups/cascades and ordered block/question queries
create index if not exists questions_rule_block_pos_idx
  on public.questions (rule_id, block_idx, position);

-- 3. Per-user, per-question relational stats
create table if not exists public.user_question_stats (
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id text not null references public.questions(id) on delete cascade,
  attempts int not null default 0,
  correct int not null default 0,
  last_ok boolean not null default false,
  history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, question_id)
);

-- Index FK column question_id (user_id is already leading column of PK)
create index if not exists user_question_stats_question_id_idx
  on public.user_question_stats (question_id);

-- 4. Enable Row Level Security on all 3 tables
alter table public.rules enable row level security;
alter table public.questions enable row level security;
alter table public.user_question_stats enable row level security;

-- 5. Principle of Least Privilege grants for Supabase Data API
-- Block anonymous scraping of public.questions (and rules/stats) via publishable key
revoke all on table public.rules from anon, authenticated;
revoke all on table public.questions from anon, authenticated;
revoke all on table public.user_question_stats from anon, authenticated;

grant select on table public.rules to authenticated;
grant select on table public.questions to authenticated;
grant select, insert, update, delete on table public.user_question_stats to authenticated;

-- 6. Idempotent RLS policies (initplan-optimized with (select auth.uid()))

-- public.rules: authenticated read access
drop policy if exists "rules_select_authenticated" on public.rules;
create policy "rules_select_authenticated"
  on public.rules
  for select
  to authenticated
  using (true);

-- public.questions: authenticated read access only (NOT anon)
drop policy if exists "questions_select_authenticated" on public.questions;
create policy "questions_select_authenticated"
  on public.questions
  for select
  to authenticated
  using (true);

-- public.user_question_stats: strict per-user ownership for authenticated users
drop policy if exists "user_question_stats_select_own" on public.user_question_stats;
create policy "user_question_stats_select_own"
  on public.user_question_stats
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "user_question_stats_insert_own" on public.user_question_stats;
create policy "user_question_stats_insert_own"
  on public.user_question_stats
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_question_stats_update_own" on public.user_question_stats;
create policy "user_question_stats_update_own"
  on public.user_question_stats
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_question_stats_delete_own" on public.user_question_stats;
create policy "user_question_stats_delete_own"
  on public.user_question_stats
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

