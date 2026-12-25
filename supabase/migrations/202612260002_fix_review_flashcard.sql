-- 修复：review_flashcard 的 UPDATE 中 RHS 的 review_count 与 RETURNS TABLE 的 OUT 参数重名，
-- 真机执行报 42702 column reference "review_count" is ambiguous。
-- 仅重建该函数（签名、返回列、SECURITY INVOKER、search_path 与授权均不变），可安全重复执行。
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

  -- 给表起别名并限定 RHS 的 review_count，避免与 OUT 参数重名。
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

grant execute on function public.review_flashcard(text, text) to authenticated;
revoke all on function public.review_flashcard(text, text) from anon;
