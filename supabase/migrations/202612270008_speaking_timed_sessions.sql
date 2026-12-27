-- 口语练习 · 计时练习记录
--
-- 用途：/speaking 的“口语计时练习”面板在“结束并记录”时插入一行，并读取/删除本人记录。
-- 数据隔离：所有行只允许本人 select / insert / delete；不提供 update。
-- 可重复执行：建表/索引使用 if not exists，策略先 drop policy if exists 再重建，
-- grant / revoke 均为幂等语句。不改动其他表。
-- 依赖：0001（auth.users、speaking_questions）。

create table if not exists public.speaking_timed_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id text references public.speaking_questions(id) on delete set null,
  question_snapshot text not null check (char_length(btrim(question_snapshot)) between 1 and 1000),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_seconds integer not null check (duration_seconds between 1 and 86400),
  created_at timestamptz not null default now(),
  constraint speaking_timed_sessions_ended_after_started check (ended_at >= started_at)
);

comment on table public.speaking_timed_sessions is '口语计时练习记录：仅本人可读写，时长 1–86400 秒';
comment on column public.speaking_timed_sessions.question_id is '绑定的口语题目；自由练习时为 null';
comment on column public.speaking_timed_sessions.question_snapshot is '开始计时时的题目文本快照（1–1000 字符）；自由练习为“自由口语练习”';

create index if not exists speaking_timed_sessions_user_time_idx
  on public.speaking_timed_sessions(user_id, created_at desc);

alter table public.speaking_timed_sessions enable row level security;

drop policy if exists "speaking_timed_sessions_select_own" on public.speaking_timed_sessions;
create policy "speaking_timed_sessions_select_own" on public.speaking_timed_sessions
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "speaking_timed_sessions_insert_own" on public.speaking_timed_sessions;
create policy "speaking_timed_sessions_insert_own" on public.speaking_timed_sessions
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "speaking_timed_sessions_delete_own" on public.speaking_timed_sessions;
create policy "speaking_timed_sessions_delete_own" on public.speaking_timed_sessions
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.speaking_timed_sessions from anon;
revoke all on public.speaking_timed_sessions from public;
revoke all on public.speaking_timed_sessions from authenticated;
grant select, insert, delete on public.speaking_timed_sessions to authenticated;
