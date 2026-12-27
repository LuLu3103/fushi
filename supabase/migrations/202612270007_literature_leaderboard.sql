-- 文献打卡 · 同伴今日状态与本月排行榜（只读聚合）
--
-- 用途：/literature 的“打卡同伴 · 本月排行”面板通过 public.get_literature_leaderboard() 读取：
--   · 所有已注册同伴（数据源 auth.users）的展示昵称；
--   · 今天是否已有 literature_records（public.app_today()，Asia/Shanghai）；
--   · 本月 1 日至今的打卡天数（普通打卡与补卡都算 1 天；表中同一用户同一天至多 1 条）；
--   · 当前连续打卡天数（今天已打卡则从今天起算；今天未打但昨天打了则从昨天起算，补卡也延续连续）；
--   · 是否为当前登录用户（auth.uid()）。
--
-- 隐私：函数只读取 auth.users.id、raw_user_meta_data->>'display_name'，以及
-- literature_records.user_id、record_date。只返回昵称与聚合后的打卡统计，
-- 不返回邮箱、文献标题、文献 ID 或补卡备注，也不返回逐条记录或逐日明细。
--
-- 权限：SECURITY DEFINER 只用于跨 RLS 汇总所有同伴的存在性与计数；函数体是一条只读 SELECT，
-- 不接受参数、不写入任何数据。EXECUTE 只授予 authenticated（先收回 public 与 anon）。
--
-- 可重复执行：只有 create or replace function / revoke / grant，不改表、不改策略、不碰已有数据。
-- 依赖：0001（app_today、literature_records、auth.users）。
--
-- 展示昵称规则（与前端 src/lib/literature-leaderboard.ts 对齐）：
--   btrim(raw_user_meta_data->>'display_name')，最多取前 20 个字符；
--   为空时回退为“学习者” + 用户 UUID 去掉连字符后的前 4 位。
-- 排序：month_checkins DESC, today_checked DESC, display_name ASC, user_id ASC（稳定）。

create or replace function public.get_literature_leaderboard()
returns table (
  user_id uuid,
  display_name text,
  today_checked boolean,
  month_checkins integer,
  is_self boolean,
  current_streak integer
)
language sql
stable
security definer
set search_path = public
as $$
  with bounds as (
    select
      public.app_today() as today,
      date_trunc('month', public.app_today())::date as month_start,
      auth.uid() as viewer_id
  ),
  active_days as (
    select distinct r.user_id as uid, r.record_date as day
    from public.literature_records r
  ),
  monthly as (
    select
      r.user_id as uid,
      count(*)::integer as month_checkins,
      bool_or(r.record_date = b.today) as today_checked
    from public.literature_records r
    cross join bounds b
    where r.record_date >= b.month_start
      and r.record_date <= b.today
    group by r.user_id
  ),
  anchors as (
    select
      u.id as uid,
      case
        when exists (select 1 from active_days d where d.uid = u.id and d.day = b.today) then b.today
        when exists (select 1 from active_days d where d.uid = u.id and d.day = b.today - 1) then b.today - 1
        else null
      end as anchor_day
    from auth.users u
    cross join bounds b
  ),
  streak_days as (
    select
      a.uid,
      a.anchor_day,
      d.day,
      row_number() over (partition by a.uid order by d.day desc) as rn
    from anchors a
    join active_days d
      on d.uid = a.uid
     and a.anchor_day is not null
     and d.day <= a.anchor_day
  ),
  streaks as (
    select
      s.uid,
      count(*)::integer as current_streak
    from streak_days s
    where s.day = s.anchor_day - (s.rn - 1)::integer
    group by s.uid
  ),
  people as (
    select
      u.id as uid,
      coalesce(
        nullif(left(btrim(coalesce(u.raw_user_meta_data ->> 'display_name', '')), 20), ''),
        '学习者' || left(replace(u.id::text, '-', ''), 4)
      ) as display_name,
      coalesce(m.today_checked, false) as today_checked,
      coalesce(m.month_checkins, 0) as month_checkins,
      (b.viewer_id is not null and u.id = b.viewer_id) as is_self,
      coalesce(s.current_streak, 0) as current_streak
    from auth.users u
    cross join bounds b
    left join monthly m on m.uid = u.id
    left join streaks s on s.uid = u.id
  )
  select
    p.uid as user_id,
    p.display_name,
    p.today_checked,
    p.month_checkins,
    p.is_self,
    p.current_streak
  from people p
  order by
    p.month_checkins desc,
    p.today_checked desc,
    p.display_name asc,
    p.uid asc;
$$;

-- ───────────────────────── 授权：仅已登录的 authenticated 可以调用 ─────────────────────────
-- PostgreSQL 新函数默认对 PUBLIC 授予 EXECUTE，这里先全部收回，再只授予 authenticated。
revoke all on function public.get_literature_leaderboard() from public;
revoke all on function public.get_literature_leaderboard() from anon;
grant execute on function public.get_literature_leaderboard() to authenticated;
