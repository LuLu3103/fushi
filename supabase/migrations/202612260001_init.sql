-- 复试备考系统 · 临床肿瘤学复试备考
-- 在 Supabase SQL Editor 中整段执行，或使用 npm run db:apply。
-- 设计：所有学习数据按 auth.uid() 隔离；教材/内置题库只读；每位用户可导入自己的题库。

create extension if not exists pgcrypto;

-- 固定使用中国标准时间，避免数据库 UTC 日期在 0–8 点之间错位。
create or replace function public.app_today()
returns date
language sql
stable
set timezone = 'Asia/Shanghai'
as $$ select current_date $$;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ─────────────────────────────── 教材内容（共享只读） ───────────────────────────────
create table if not exists public.textbook_parts (
  id text primary key,
  title text not null,
  sort_order integer not null
);

create table if not exists public.textbook_chapters (
  id text primary key,
  part_id text not null references public.textbook_parts(id) on delete cascade,
  title text not null,
  sort_order integer not null,
  pdf_page_start integer not null,
  pdf_page_end integer not null,
  intro_md text not null default ''
);

create table if not exists public.textbook_sections (
  id text primary key,
  chapter_id text not null references public.textbook_chapters(id) on delete cascade,
  title text not null,
  sort_order integer not null,
  pdf_page_start integer not null,
  pdf_page_end integer not null,
  intro_md text not null default '',
  is_virtual boolean not null default false
);

create table if not exists public.textbook_cards (
  id text primary key,
  chapter_id text not null references public.textbook_chapters(id) on delete cascade,
  section_id text not null references public.textbook_sections(id) on delete cascade,
  group_key text,
  group_order integer,
  group_eyebrow text,
  group_title text,
  group_intro_md text,
  sort_order integer not null,
  title text not null,
  content_md text not null default '',
  page_start integer,
  page_end integer,
  word_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists textbook_sections_chapter_idx on public.textbook_sections(chapter_id, sort_order);
create index if not exists textbook_cards_section_idx on public.textbook_cards(section_id, sort_order);
create index if not exists textbook_cards_chapter_idx on public.textbook_cards(chapter_id);

-- 全文搜索：仅搜索知识点标题/正文；章节笔记由前端按当前用户 RLS 范围检索。
-- 使用 SECURITY INVOKER，调用者仍受 textbook_cards 与相关表的 RLS 约束。
create or replace function public.search_textbook_cards(p_query text)
returns table (
  id text,
  section_id text,
  chapter_id text,
  title text,
  content_md text,
  section_title text,
  chapter_title text,
  part_title text,
  page_start integer,
  page_end integer
)
language sql
stable
security invoker
set search_path = public
as $$
  with q as (
    select '%' || btrim(coalesce(p_query, '')) || '%' as pattern
  )
  select
    c.id,
    c.section_id,
    c.chapter_id,
    c.title,
    c.content_md,
    s.title as section_title,
    ch.title as chapter_title,
    p.title as part_title,
    c.page_start,
    c.page_end
  from public.textbook_cards c
  join public.textbook_sections s on s.id = c.section_id
  join public.textbook_chapters ch on ch.id = c.chapter_id
  join public.textbook_parts p on p.id = ch.part_id
  cross join q
  where btrim(coalesce(p_query, '')) <> ''
    and (c.title ilike q.pattern or c.content_md ilike q.pattern)
  order by (c.title ilike q.pattern) desc, c.chapter_id, c.sort_order
  limit 60;
$$;

-- ─────────────────────────────── 章节笔记（每人每章一条） ───────────────────────────────
create table if not exists public.chapter_notes (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  chapter_id text not null references public.textbook_chapters(id) on delete cascade,
  content_md text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, chapter_id)
);

create trigger chapter_notes_touch before update on public.chapter_notes
for each row execute function public.touch_updated_at();

-- ─────────────────────────────── 闪卡与复习记录 ───────────────────────────────
create table if not exists public.flashcards (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  card_id text not null references public.textbook_cards(id) on delete cascade,
  next_review_date date not null default public.app_today(),
  last_result text check (last_result in ('known', 'fuzzy', 'unknown')),
  last_reviewed_at timestamptz,
  review_count integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (user_id, card_id)
);

create index if not exists flashcards_due_idx on public.flashcards(user_id, next_review_date);

create table if not exists public.flashcard_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  card_id text not null references public.textbook_cards(id) on delete cascade,
  result text not null check (result in ('known', 'fuzzy', 'unknown')),
  reviewed_at timestamptz not null default now(),
  review_date date not null default public.app_today()
);

create index if not exists flashcard_reviews_user_day_idx on public.flashcard_reviews(user_id, review_date);

-- 原子地推进复习队列：会 → 3 天后，模糊 → 1 天后，不会 → 留在今天队尾。
create or replace function public.review_flashcard(p_card_id text, p_result text)
returns table (next_review_date date, last_result text, last_reviewed_at timestamptz, review_count integer)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_today date := public.app_today();
  v_next date;
begin
  if v_user is null then
    raise exception '请先登录' using errcode = '28000';
  end if;
  if p_result not in ('known', 'fuzzy', 'unknown') then
    raise exception '无效的复习结果';
  end if;
  v_next := case p_result
    when 'known' then v_today + 3
    when 'fuzzy' then v_today + 1
    else v_today
  end;

  -- 给表起别名并限定 RHS 的 review_count，避免与 RETURNS TABLE 的 OUT 参数重名（42702）。
  update public.flashcards as f
  set next_review_date = v_next,
      last_result = p_result,
      last_reviewed_at = now(),
      review_count = f.review_count + 1
  where f.user_id = v_user and f.card_id = p_card_id;
  if not found then
    raise exception '这张闪卡不存在或尚未加入';
  end if;

  insert into public.flashcard_reviews(user_id, card_id, result, review_date)
  values (v_user, p_card_id, p_result, v_today);

  return query
  select f.next_review_date, f.last_result, f.last_reviewed_at, f.review_count
  from public.flashcards f
  where f.user_id = v_user and f.card_id = p_card_id;
end;
$$;

-- ─────────────────────────────── 文献阅读打卡 ───────────────────────────────
create table if not exists public.literature_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  record_date date not null,
  title text not null check (char_length(btrim(title)) between 1 and 400),
  literature_id text not null check (char_length(btrim(literature_id)) between 1 and 200),
  is_makeup boolean not null default false,
  makeup_note text check (makeup_note is null or char_length(makeup_note) <= 600),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, record_date)
);

create index if not exists literature_user_date_idx on public.literature_records(user_id, record_date desc);

create or replace function public.validate_literature_record()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_today date := public.app_today();
  v_used integer;
begin
  if new.user_id is null then
    raise exception '请先登录';
  end if;
  new.title := btrim(new.title);
  new.literature_id := btrim(new.literature_id);
  if new.record_date > v_today then
    raise exception '不能给未来日期打卡';
  end if;

  if new.record_date = v_today then
    if new.is_makeup then
      raise exception '今天无需补卡，请直接记录今日文献';
    end if;
    new.makeup_note := null;
  else
    if not new.is_makeup then
      raise exception '补记过去日期请使用补卡，并填写一句备注';
    end if;
    if new.record_date < v_today - 7 then
      raise exception '只能补最近 7 天内的漏卡';
    end if;
    if new.makeup_note is null or btrim(new.makeup_note) = '' then
      raise exception '补卡必须填写一句备注';
    end if;
    new.makeup_note := btrim(new.makeup_note);

    select count(*) into v_used
    from public.literature_records r
    where r.user_id = new.user_id
      and r.is_makeup
      and r.record_date >= date_trunc('month', new.record_date)::date
      and r.record_date < (date_trunc('month', new.record_date) + interval '1 month')::date
      and r.id <> new.id;
    if v_used >= 2 then
      raise exception '每月最多补卡 2 次，该月次数已用完';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger literature_records_validate
before insert or update on public.literature_records
for each row execute function public.validate_literature_record();

-- ─────────────────────────────── 英语口语题库与练习 ───────────────────────────────
create table if not exists public.speaking_questions (
  id text primary key,
  category text not null,
  question text not null,
  question_zh text not null default '',
  prompts jsonb not null default '[]'::jsonb,
  reference_answer text not null,
  sort_order integer not null default 0
);

create table if not exists public.speaking_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id text references public.speaking_questions(id) on delete set null,
  question_snapshot text not null,
  question_category text not null,
  reference_snapshot text not null,
  answer_text text not null,
  feedback jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists speaking_attempts_user_time_idx on public.speaking_attempts(user_id, created_at desc);

create table if not exists public.expressions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  text text not null check (char_length(btrim(text)) between 1 and 2000),
  note text check (note is null or char_length(note) <= 800),
  tags text[] not null default '{}',
  source_type text not null default 'manual' check (source_type in ('reference', 'feedback', 'manual')),
  source_attempt_id uuid references public.speaking_attempts(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists expressions_user_time_idx on public.expressions(user_id, created_at desc);

-- ─────────────────────────────── 面试题库、刷题与错题本 ───────────────────────────────
create table if not exists public.interview_questions (
  id text primary key default ('q-' || gen_random_uuid()::text),
  owner_id uuid references auth.users(id) on delete cascade,
  category text not null,
  question text not null check (char_length(btrim(question)) between 1 and 2000),
  reference_answer text not null default '',
  keywords text[] not null default '{}',
  difficulty smallint not null default 2 check (difficulty between 1 and 5),
  tags text[] not null default '{}',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists interview_questions_owner_idx on public.interview_questions(owner_id, category);

create table if not exists public.interview_progress (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id text not null references public.interview_questions(id) on delete cascade,
  familiarity text check (familiarity in ('known', 'fuzzy', 'unknown')),
  in_mistakes boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, question_id)
);

create trigger interview_progress_touch before update on public.interview_progress
for each row execute function public.touch_updated_at();

-- ─────────────────────────────── 模拟面试 ───────────────────────────────
create table if not exists public.mock_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mode text not null check (mode in ('gentle', 'stress')),
  question_count smallint not null check (question_count between 3 and 10),
  status text not null default 'in_progress' check (status in ('in_progress', 'completed', 'abandoned')),
  current_position integer not null default 0,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  total_seconds integer,
  created_at timestamptz not null default now()
);

create index if not exists mock_sessions_user_time_idx on public.mock_sessions(user_id, started_at desc);

create table if not exists public.mock_session_questions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.mock_sessions(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  position integer not null,
  question_id text references public.interview_questions(id) on delete set null,
  category text not null,
  question text not null,
  reference_answer text not null default '',
  keywords text[] not null default '{}',
  difficulty smallint not null default 2,
  phase text not null default 'pending' check (phase in (
    'pending', 'main_thinking', 'main_answering',
    'followup_thinking', 'followup_answering', 'completed'
  )),
  phase_started_at timestamptz,
  thinking_seconds integer not null default 0,
  answering_seconds integer not null default 0,
  current_round smallint not null default 0 check (current_round between 0 and 3),
  main_answer text,
  main_feedback text,
  followups jsonb not null default '[]'::jsonb,
  closing_feedback text,
  improvement_points jsonb not null default '[]'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (session_id, position)
);

create index if not exists mock_questions_session_idx on public.mock_session_questions(session_id, position);

-- ─────────────────────────────── Row Level Security ───────────────────────────────
alter table public.textbook_parts enable row level security;
alter table public.textbook_chapters enable row level security;
alter table public.textbook_sections enable row level security;
alter table public.textbook_cards enable row level security;
alter table public.chapter_notes enable row level security;
alter table public.flashcards enable row level security;
alter table public.flashcard_reviews enable row level security;
alter table public.literature_records enable row level security;
alter table public.speaking_questions enable row level security;
alter table public.speaking_attempts enable row level security;
alter table public.expressions enable row level security;
alter table public.interview_questions enable row level security;
alter table public.interview_progress enable row level security;
alter table public.mock_sessions enable row level security;
alter table public.mock_session_questions enable row level security;

-- 内容：登录后只读
create policy "textbook_parts_read" on public.textbook_parts for select to authenticated using (true);
create policy "textbook_chapters_read" on public.textbook_chapters for select to authenticated using (true);
create policy "textbook_sections_read" on public.textbook_sections for select to authenticated using (true);
create policy "textbook_cards_read" on public.textbook_cards for select to authenticated using (true);
create policy "speaking_questions_read" on public.speaking_questions for select to authenticated using (true);

-- 笔记：仅本人读写
create policy "chapter_notes_select_own" on public.chapter_notes for select to authenticated using ((select auth.uid()) = user_id);
create policy "chapter_notes_insert_own" on public.chapter_notes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "chapter_notes_update_own" on public.chapter_notes for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "chapter_notes_delete_own" on public.chapter_notes for delete to authenticated using ((select auth.uid()) = user_id);

-- 闪卡：仅本人读写
create policy "flashcards_select_own" on public.flashcards for select to authenticated using ((select auth.uid()) = user_id);
create policy "flashcards_insert_own" on public.flashcards for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "flashcards_update_own" on public.flashcards for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "flashcards_delete_own" on public.flashcards for delete to authenticated using ((select auth.uid()) = user_id);
create policy "flashcard_reviews_select_own" on public.flashcard_reviews for select to authenticated using ((select auth.uid()) = user_id);
create policy "flashcard_reviews_insert_own" on public.flashcard_reviews for insert to authenticated with check ((select auth.uid()) = user_id);

-- 文献记录：仅本人读写（补卡限制由触发器强制执行）
create policy "literature_select_own" on public.literature_records for select to authenticated using ((select auth.uid()) = user_id);
create policy "literature_insert_own" on public.literature_records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "literature_update_own" on public.literature_records for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "literature_delete_own" on public.literature_records for delete to authenticated using ((select auth.uid()) = user_id);

-- 口语练习与表达积累：仅本人
create policy "speaking_attempts_select_own" on public.speaking_attempts for select to authenticated using ((select auth.uid()) = user_id);
create policy "speaking_attempts_insert_own" on public.speaking_attempts for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "speaking_attempts_update_own" on public.speaking_attempts for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "speaking_attempts_delete_own" on public.speaking_attempts for delete to authenticated using ((select auth.uid()) = user_id);

create policy "expressions_select_own" on public.expressions for select to authenticated using ((select auth.uid()) = user_id);
create policy "expressions_insert_own" on public.expressions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "expressions_update_own" on public.expressions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "expressions_delete_own" on public.expressions for delete to authenticated using ((select auth.uid()) = user_id);

-- 面试题库：内置题库所有登录用户可读；用户导入的题仅本人可见可改
create policy "interview_questions_read" on public.interview_questions for select to authenticated
  using (owner_id is null or owner_id = (select auth.uid()));
create policy "interview_questions_insert_own" on public.interview_questions for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "interview_questions_update_own" on public.interview_questions for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "interview_questions_delete_own" on public.interview_questions for delete to authenticated
  using (owner_id = (select auth.uid()));

-- 刷题进度：仅本人
create policy "interview_progress_select_own" on public.interview_progress for select to authenticated using ((select auth.uid()) = user_id);
create policy "interview_progress_insert_own" on public.interview_progress for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "interview_progress_update_own" on public.interview_progress for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "interview_progress_delete_own" on public.interview_progress for delete to authenticated using ((select auth.uid()) = user_id);

-- 模拟面试：仅本人
create policy "mock_sessions_select_own" on public.mock_sessions for select to authenticated using ((select auth.uid()) = user_id);
create policy "mock_sessions_insert_own" on public.mock_sessions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mock_sessions_update_own" on public.mock_sessions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mock_sessions_delete_own" on public.mock_sessions for delete to authenticated using ((select auth.uid()) = user_id);

create policy "mock_questions_select_own" on public.mock_session_questions for select to authenticated using ((select auth.uid()) = user_id);
create policy "mock_questions_insert_own" on public.mock_session_questions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "mock_questions_update_own" on public.mock_session_questions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "mock_questions_delete_own" on public.mock_session_questions for delete to authenticated using ((select auth.uid()) = user_id);

-- ─────────────────────────────── 授权 ───────────────────────────────
revoke all on public.textbook_parts, public.textbook_chapters, public.textbook_sections, public.textbook_cards,
  public.chapter_notes, public.flashcards, public.flashcard_reviews, public.literature_records,
  public.speaking_questions, public.speaking_attempts, public.expressions,
  public.interview_questions, public.interview_progress, public.mock_sessions, public.mock_session_questions
from anon;

grant select on public.textbook_parts, public.textbook_chapters, public.textbook_sections, public.textbook_cards, public.speaking_questions to authenticated;
grant select, insert, update, delete on public.chapter_notes, public.flashcards, public.flashcard_reviews,
  public.literature_records, public.speaking_attempts, public.expressions, public.interview_progress,
  public.mock_sessions, public.mock_session_questions to authenticated;
grant select, insert, update, delete on public.interview_questions to authenticated;
grant select on public.flashcard_reviews to authenticated;

grant execute on function public.app_today() to authenticated;
grant execute on function public.review_flashcard(text, text) to authenticated;
grant execute on function public.search_textbook_cards(text) to authenticated;
revoke all on function public.review_flashcard(text, text) from anon;
revoke all on function public.search_textbook_cards(text) from anon;

-- 内置题库由导入脚本使用 service_role 写入（owner_id = null）。
