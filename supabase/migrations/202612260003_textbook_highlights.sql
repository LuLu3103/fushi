-- 教材精读 · 卡片正文个人高亮
-- 每行保存用户在教材卡片正文里选中的一段纯文本（前端已把空白折叠为单个空格，长度 2–300 字符）。
-- 高亮属于个人学习数据：按 auth.uid() 隔离，仅本人可读写；教材卡片仍是共享只读内容。
-- 在 Supabase SQL Editor 中整段执行，可安全重复执行。

create table if not exists public.textbook_highlights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  card_id text not null references public.textbook_cards(id) on delete cascade,
  quote text not null,
  created_at timestamptz not null default now(),
  constraint textbook_highlights_quote_len_check check (char_length(quote) between 2 and 300),
  -- 300 字符（最多约 1200 字节）的 quote 放进 B-tree 唯一索引是安全的；
  -- 同一用户、同一卡片、同一段文字只保留一条高亮。
  constraint textbook_highlights_user_card_quote_key unique (user_id, card_id, quote)
);

create index if not exists textbook_highlights_user_card_idx
  on public.textbook_highlights(user_id, card_id, created_at);

alter table public.textbook_highlights enable row level security;

-- 仅本人可读写（与 0001 的 chapter_notes / flashcards 等表保持一致）。
drop policy if exists "textbook_highlights_select_own" on public.textbook_highlights;
create policy "textbook_highlights_select_own" on public.textbook_highlights for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "textbook_highlights_insert_own" on public.textbook_highlights;
create policy "textbook_highlights_insert_own" on public.textbook_highlights for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "textbook_highlights_update_own" on public.textbook_highlights;
create policy "textbook_highlights_update_own" on public.textbook_highlights for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "textbook_highlights_delete_own" on public.textbook_highlights;
create policy "textbook_highlights_delete_own" on public.textbook_highlights for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.textbook_highlights from anon;
grant select, insert, update, delete on public.textbook_highlights to authenticated;
