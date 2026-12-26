-- 学习数据备份恢复的数据库支持（配合设置页“数据备份与恢复”）
--
-- 背景：
-- 1. literature_records 的 validate_literature_record() 触发器只允许普通用户
--    “当天正常打卡”和“最近 7 天内、带备注、每月最多 2 次”的补卡，跨天后恢复历史
--    正常打卡会被拒绝。恢复服务经登录鉴权后使用仅保存在服务端的 service role key 写入，
--    所以这里增加一条仅 auth.role() = 'service_role' 可用的恢复路径：仍校验 user_id 非空、
--    trim title / literature_id 并设置 updated_at = now()，但允许任意历史日期及备份中原有的
--    is_makeup / makeup_note。普通 authenticated / anon 仍走原来的打卡规则，报错完全不变。
--    函数签名、触发器都不变，无需重建触发器。
-- 2. flashcard_reviews 在 0001 中只有 select / insert 的 RLS policy，没有本人 DELETE policy。
--    这里补上，恢复时该表即可与其它表一样使用登录用户客户端清理自己的旧复习记录。
--
-- 请在 0001..0003 之后按文件名顺序执行；可在 Supabase SQL Editor 中整段执行，可安全重复执行。
-- 只重建函数与新增 policy，不改动任何现有数据。

create or replace function public.validate_literature_record()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_today date := public.app_today();
  v_used integer;
begin
  -- 仅服务端的备份恢复路径：/api/settings/backup 先校验登录会话，再由服务端用
  -- SUPABASE_SERVICE_ROLE_KEY 访问数据库；该 key 不会下发给浏览器，客户端无法触发此分支。
  -- auth.role() 读取 PostgREST 请求 JWT 的 role claim：service role 请求为 'service_role'，
  -- 普通 authenticated / anon 请求仍执行下方原有的日期与补卡规则。
  if auth.role() = 'service_role' then
    if new.user_id is null then
      raise exception '请先登录';
    end if;
    new.title := btrim(new.title);
    new.literature_id := btrim(new.literature_id);
    new.updated_at := now();
    return new;
  end if;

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

-- flashcard_reviews：仅本人可删除自己的复习记录，写法与 0001 中其它表的 *_delete_own 一致。
-- 0001 的 grant 已对 authenticated 授予该表 delete 权限（grant select, insert, update, delete ...），
-- 这里无需再补 grant。
drop policy if exists "flashcard_reviews_delete_own" on public.flashcard_reviews;
create policy "flashcard_reviews_delete_own" on public.flashcard_reviews
  for delete to authenticated
  using ((select auth.uid()) = user_id);
