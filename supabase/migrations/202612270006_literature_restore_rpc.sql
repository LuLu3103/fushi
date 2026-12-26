-- 浏览器端备份恢复所需的文献打卡恢复 RPC（纯静态站点使用）
--
-- 背景：
-- 站点已改为纯静态导出，浏览器使用登录用户的 JWT + RLS 直连 Supabase，不再有 Next API 路由，
-- 浏览器中也不能持有 service role key。0004 为 validate_literature_record() 增加的
-- auth.role() = 'service_role' 恢复分支无法再从浏览器使用，而普通用户规则只允许“当天正常打卡”
-- 和“最近 7 天内、带备注、每月最多 2 次”的补卡，跨天后无法把历史文献记录写回。
--
-- 方案：
-- 1. validate_literature_record() 保留 0004 的 service_role 分支和全部普通用户规则，仅额外增加
--    一个只在当前事务内有效的 GUC 例外：app.literature_restore = 'on' 时，仍要求
--    new.user_id = auth.uid()，仍然 trim title/literature_id、设置 updated_at = now() 后返回；
--    不修改 record_date / is_makeup / makeup_note，所以历史日期和原有补卡标记可以原样恢复。
--    PostgREST 不暴露 set_config，普通 authenticated / anon 没有接口可以打开这个分支；
--    GUC 由下方 SECURITY DEFINER 的 restore_literature_records() 用 set_config(..., true)
--    （is_local = true，事务结束即失效）打开，并在返回前显式关闭。
-- 2. 新增 public.restore_literature_records(p_rows jsonb) returns integer（SECURITY DEFINER），
--    只允许已登录用户替换“自己”的 literature_records：
--    - 校验 auth.uid() 非空、p_rows 是 JSON 数组、最多 100000 行；
--    - 先完整校验所有行（字段齐全、类型/长度/日期合法、id 与 record_date 不重复），再删除；
--    - 忽略 payload 里的 user_id，一律写入 auth.uid()；删除也只按 user_id = auth.uid() 限定；
--    - 删除当前用户的全部文献记录后，按备份内容整表插入（id 合法则保留，缺失/null 则生成）；
--    - 整次调用是一条语句、一个事务：任一行失败会连删除一起回滚，当前用户原数据保持不变；
--    - 返回实际插入的行数。
-- 3. 只把 execute 权限授予 authenticated（先 revoke public/anon），不向浏览器暴露 service role。
--
-- 安全说明：SECURITY DEFINER 会绕过 RLS，所以函数内每一条删除/写入都必须显式按 auth.uid()
-- 归属过滤/赋值，不能信任 p_rows 中的任何归属字段。普通交互仍走 0004 的日期与补卡规则。
--
-- 依赖：0001（表、触发器、普通规则）、0004（service_role 恢复分支、flashcard_reviews DELETE policy）。
-- 可在 Supabase SQL Editor 中整段执行；全部是 create or replace / revoke / grant，可安全重复执行，
-- 不会重建触发器、不会改动任何现有数据。本文件只涉及 literature_records 的恢复函数与授权，
-- 其他 10 张表仍由浏览器登录会话经 RLS 读写。

-- ───────────────────────── 1. 文献打卡校验触发器：加入事务内恢复分支 ─────────────────────────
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

  -- 浏览器备份恢复专用：只能由下方 restore_literature_records() 在同一个事务内用
  -- set_config('app.literature_restore', 'on', true) 打开；事务结束（提交或回滚）自动失效。
  -- 额外要求 new.user_id = auth.uid()，保证即使 GUC 被误开也只能恢复当前登录用户自己的行。
  -- 仍 trim 标题/文献 ID 并覆盖 updated_at，其余字段（日期、is_makeup、makeup_note）原样写入。
  if current_setting('app.literature_restore', true) = 'on'
     and auth.uid() is not null
     and new.user_id = auth.uid() then
    new.title := btrim(new.title);
    new.literature_id := btrim(new.literature_id);
    new.updated_at := now();
    return new;
  end if;

  -- 0004 保留的 service role 恢复路径：仅服务端脚本/旧 API 可用，浏览器无法触发。
  if auth.role() = 'service_role' then
    new.title := btrim(new.title);
    new.literature_id := btrim(new.literature_id);
    new.updated_at := now();
    return new;
  end if;

  -- 普通 authenticated 打卡规则（与 0001 / 0004 完全一致，未放宽）：
  -- 不能补未来日期；当天正常打卡；过去日期只能补最近 7 天、必须带备注、每月最多 2 次。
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

-- ───────────────────────── 2. 浏览器恢复 RPC：只替换当前用户自己的文献记录 ─────────────────────────
create or replace function public.restore_literature_records(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_total integer;
  v_index integer;
  v_row jsonb;
  v_id uuid;
  v_record_date date;
  v_title text;
  v_literature_id text;
  v_is_makeup boolean;
  v_makeup_note text;
  v_created_at timestamptz;
  v_updated_at timestamptz;
  v_seen_ids uuid[] := array[]::uuid[];
  v_seen_dates date[] := array[]::date[];
  v_count integer := 0;
begin
  -- 只允许已登录用户；没有 JWT 的 anon / 缺失 sub 的调用一律拒绝。
  if v_user is null then
    raise exception '请先登录后再恢复文献打卡';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception '文献打卡恢复数据必须是 JSON 数组';
  end if;

  v_total := jsonb_array_length(p_rows);
  if v_total > 100000 then
    raise exception '文献打卡恢复数据超过 100000 行上限';
  end if;

  -- 第一遍只做校验，不修改任何数据：任何字段问题都在删除旧记录之前报错。
  for v_index in 1 .. v_total loop
    v_row := p_rows -> (v_index - 1);
    if v_row is null or jsonb_typeof(v_row) <> 'object' then
      raise exception '第 % 行文献记录必须是 JSON 对象', v_index;
    end if;

    -- id：缺失或 null 时在写入时生成；给定时必须是合法 uuid，且备份内不能重复。
    if v_row ? 'id' and jsonb_typeof(v_row -> 'id') <> 'null' then
      if jsonb_typeof(v_row -> 'id') <> 'string' then
        raise exception '第 % 行文献记录的 id 必须是 UUID 字符串', v_index;
      end if;
      begin
        v_id := (v_row ->> 'id')::uuid;
      exception when others then
        raise exception '第 % 行文献记录的 id 不是合法的 UUID', v_index;
      end;
      if v_id = any(v_seen_ids) then
        raise exception '第 % 行文献记录的 id 与前面的记录重复', v_index;
      end if;
      v_seen_ids := array_append(v_seen_ids, v_id);
    end if;

    if not (v_row ? 'record_date') or jsonb_typeof(v_row -> 'record_date') <> 'string' then
      raise exception '第 % 行文献记录缺少 record_date，或其类型不是字符串', v_index;
    end if;
    begin
      v_record_date := (v_row ->> 'record_date')::date;
    exception when others then
      raise exception '第 % 行文献记录的 record_date 不是有效日期（YYYY-MM-DD）', v_index;
    end;
    if v_record_date = any(v_seen_dates) then
      raise exception '第 % 行文献记录的 record_date 与前面的记录重复', v_index;
    end if;
    v_seen_dates := array_append(v_seen_dates, v_record_date);

    if not (v_row ? 'title') or jsonb_typeof(v_row -> 'title') <> 'string' then
      raise exception '第 % 行文献记录缺少 title，或其类型不是字符串', v_index;
    end if;
    v_title := btrim(v_row ->> 'title');
    if v_title is null or char_length(v_title) < 1 or char_length(v_title) > 400 then
      raise exception '第 % 行文献记录的 title 长度必须为 1-400 个字符', v_index;
    end if;

    if not (v_row ? 'literature_id') or jsonb_typeof(v_row -> 'literature_id') <> 'string' then
      raise exception '第 % 行文献记录缺少 literature_id，或其类型不是字符串', v_index;
    end if;
    v_literature_id := btrim(v_row ->> 'literature_id');
    if v_literature_id is null or char_length(v_literature_id) < 1 or char_length(v_literature_id) > 200 then
      raise exception '第 % 行文献记录的 literature_id 长度必须为 1-200 个字符', v_index;
    end if;

    if not (v_row ? 'is_makeup') or jsonb_typeof(v_row -> 'is_makeup') <> 'boolean' then
      raise exception '第 % 行文献记录的 is_makeup 必须是布尔值', v_index;
    end if;

    if not (v_row ? 'makeup_note') then
      raise exception '第 % 行文献记录缺少 makeup_note（可为 null）', v_index;
    end if;
    if jsonb_typeof(v_row -> 'makeup_note') not in ('string', 'null') then
      raise exception '第 % 行文献记录的 makeup_note 必须是字符串或 null', v_index;
    end if;
    if jsonb_typeof(v_row -> 'makeup_note') = 'string'
       and char_length(v_row ->> 'makeup_note') > 600 then
      raise exception '第 % 行文献记录的 makeup_note 超过 600 个字符', v_index;
    end if;

    if not (v_row ? 'created_at') or jsonb_typeof(v_row -> 'created_at') <> 'string' then
      raise exception '第 % 行文献记录缺少 created_at，或其类型不是字符串', v_index;
    end if;
    begin
      v_created_at := (v_row ->> 'created_at')::timestamptz;
    exception when others then
      raise exception '第 % 行文献记录的 created_at 不是有效时间', v_index;
    end;

    if not (v_row ? 'updated_at') or jsonb_typeof(v_row -> 'updated_at') <> 'string' then
      raise exception '第 % 行文献记录缺少 updated_at，或其类型不是字符串', v_index;
    end if;
    begin
      v_updated_at := (v_row ->> 'updated_at')::timestamptz;
    exception when others then
      raise exception '第 % 行文献记录的 updated_at 不是有效时间', v_index;
    end;
  end loop;

  -- SECURITY DEFINER 绕过 RLS：必须显式只删除当前登录用户自己的记录。
  delete from public.literature_records where user_id = v_user;

  -- 仅当前事务内有效（is_local = true），事务提交/回滚后自动失效；返回前还会显式关闭。
  perform set_config('app.literature_restore', 'on', true);

  for v_index in 1 .. v_total loop
    v_row := p_rows -> (v_index - 1);
    if v_row ? 'id' and jsonb_typeof(v_row -> 'id') <> 'null' then
      v_id := (v_row ->> 'id')::uuid;
    else
      v_id := gen_random_uuid();
    end if;
    v_record_date := (v_row ->> 'record_date')::date;
    v_title := btrim(v_row ->> 'title');
    v_literature_id := btrim(v_row ->> 'literature_id');
    v_is_makeup := (v_row ->> 'is_makeup')::boolean;
    if jsonb_typeof(v_row -> 'makeup_note') = 'null' then
      v_makeup_note := null;
    else
      v_makeup_note := v_row ->> 'makeup_note';
    end if;
    v_created_at := (v_row ->> 'created_at')::timestamptz;
    v_updated_at := (v_row ->> 'updated_at')::timestamptz;

    -- user_id 一律使用 auth.uid()，绝不采用 p_rows 中的 user_id / 归属字段。
    insert into public.literature_records
      (id, user_id, record_date, title, literature_id, is_makeup, makeup_note, created_at, updated_at)
    values
      (v_id, v_user, v_record_date, v_title, v_literature_id, v_is_makeup, v_makeup_note, v_created_at, v_updated_at);
    v_count := v_count + 1;
  end loop;

  perform set_config('app.literature_restore', 'off', true);

  return v_count;
end;
$$;

-- ───────────────────────── 3. 授权：仅已登录的 authenticated 可以调用 ─────────────────────────
-- PostgreSQL 新函数默认对 PUBLIC 授予 EXECUTE，这里先全部收回，再只授予 authenticated。
revoke all on function public.restore_literature_records(jsonb) from public;
revoke all on function public.restore_literature_records(jsonb) from anon;
grant execute on function public.restore_literature_records(jsonb) to authenticated;
