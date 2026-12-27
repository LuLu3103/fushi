import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  LEADERBOARD_MIGRATION_FILE,
  LEADERBOARD_PRIVACY_NOTE,
  LEADERBOARD_RPC,
  NICKNAME_MAX_LENGTH,
  buildLeaderboard,
  countCharacters,
  fallbackDisplayName,
  leaderboardErrorMessage,
  sanitizeDisplayName,
  summarizeLeaderboard,
  validateNickname,
} from "../src/lib/literature-leaderboard";

const migrationFile = "202612270007_literature_leaderboard.sql";
const sql = readFileSync(
  fileURLToPath(new URL(`../supabase/migrations/${migrationFile}`, import.meta.url)),
  "utf8",
);
/** 去掉 `--` 行注释后再做结构性断言，避免说明文字被误判为可执行 SQL。 */
const sqlCode = sql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const functionStart = sqlCode.indexOf(
  "create or replace function public.get_literature_leaderboard()",
);
const bodyStart = sqlCode.indexOf("as $$", functionStart);
const bodyEnd = sqlCode.indexOf("$$;", bodyStart);
const functionHead = sqlCode.slice(functionStart, bodyStart);
const functionBody = sqlCode.slice(bodyStart, bodyEnd);
const grantSql = sqlCode.slice(bodyEnd);
const compactBody = functionBody.replace(/\s+/g, " ").toLowerCase();

describe("202612270007 literature leaderboard migration", () => {
  it("定义无参数、只读、稳定排序且使用 definer + 固定 search_path 的排行榜函数", () => {
    expect(functionStart).toBeGreaterThan(-1);
    expect(bodyStart).toBeGreaterThan(functionStart);
    expect(bodyEnd).toBeGreaterThan(bodyStart);
    expect(functionHead).toMatch(/returns table\s*\(/i);
    for (const column of [
      "user_id uuid",
      "display_name text",
      "today_checked boolean",
      "month_checkins integer",
      "is_self boolean",
      "current_streak integer",
    ]) {
      expect(functionHead).toContain(column);
    }
    expect(functionHead).toMatch(/\blanguage sql\b/i);
    expect(functionHead).toMatch(/\bstable\b/i);
    expect(functionHead).toMatch(/security\s+definer/i);
    expect(functionHead).toMatch(/set\s+search_path\s*=\s*public/i);
    // 函数体只有一条只读 SELECT/CTE，不接受参数，也不包含任何写入或 DDL。
    expect(functionBody).toMatch(/\bwith\b/i);
    expect(functionBody).toMatch(/\bselect\b/i);
    expect(functionBody).not.toMatch(
      /\b(insert|update|delete|truncate|merge|alter|drop|create|grant|revoke|execute|call|do)\b/i,
    );
    expect(compactBody).toContain(
      "order by p.month_checkins desc, p.today_checked desc, p.display_name asc, p.uid asc",
    );
  });

  it("从全部 auth.users 出发，只读取昵称和打卡日期并输出聚合统计（不暴露邮箱/标题/ID/备注）", () => {
    expect(functionBody).toContain("from auth.users u");
    expect(functionBody).toContain("from public.literature_records r");
    expect(functionBody).toContain("public.app_today()");
    expect(functionBody).toContain("auth.uid()");
    expect(functionBody).toContain("raw_user_meta_data ->> 'display_name'");
    expect(functionBody).toMatch(/left join monthly m on m\.uid = u\.id/i);
    expect(functionBody).toMatch(/left join streaks s on s\.uid = u\.id/i);

    expect(functionBody).toMatch(/count\(\*\)::integer as month_checkins/i);
    expect(functionBody).toMatch(/bool_or\(r\.record_date = b\.today\) as today_checked/i);
    expect(functionBody).toMatch(/r\.record_date >= b\.month_start/);
    expect(functionBody).toMatch(/r\.record_date <= b\.today/);
    // 普通打卡与补卡一视同仁，不能按 is_makeup 过滤。
    expect(functionBody).not.toMatch(/is_makeup/i);
    expect(compactBody).toContain(
      "(b.viewer_id is not null and u.id = b.viewer_id) as is_self",
    );

    // 连续打卡：今天已打卡从今天起算，否则昨天打卡从昨天起算（与 study.ts 的 computeStreak 一致）。
    expect(functionBody).toMatch(
      /when exists \(select 1 from active_days d where d\.uid = u\.id and d\.day = b\.today\) then b\.today/,
    );
    expect(functionBody).toContain("then b.today - 1");

    // 敏感字段不出现在函数体中；metadata 只取 display_name，不读取其他元数据。
    expect(functionBody).not.toMatch(/\b(email|title|literature_id|makeup_note|notes?)\b/i);
    expect(functionBody).not.toMatch(/raw_user_meta_data\s*->>?\s*'(?!display_name)/i);
  });

  it("展示昵称先 trim / 截到 20 个字符，空值回退为“学习者”+ UUID 前 4 位", () => {
    expect(compactBody).toContain(
      "left(btrim(coalesce(u.raw_user_meta_data ->> 'display_name', '')), 20)",
    );
    expect(functionBody).toContain("'学习者'");
    expect(compactBody).toContain("left(replace(u.id::text, '-', ''), 4)");
  });

  it("可重复执行，且执行权限只授予 authenticated（先收回 public 与 anon，不涉及 service_role）", () => {
    expect(sqlCode.match(/create or replace function/gi) ?? []).toHaveLength(1);
    expect(sqlCode).not.toMatch(/\bcreate\s+function\b/i);
    expect(sqlCode).not.toMatch(/\bdrop\s+function\b/i);
    expect(sqlCode).not.toMatch(/\b(create|alter|drop)\s+(table|policy|trigger|index|view)\b/i);
    expect(sqlCode).not.toMatch(/\b(insert|update|delete|truncate)\b/i);

    expect(grantSql).toMatch(
      /revoke all on function public\.get_literature_leaderboard\(\) from public;/i,
    );
    expect(grantSql).toMatch(
      /revoke all on function public\.get_literature_leaderboard\(\) from anon;/i,
    );
    const grantLines = sqlCode.match(/^\s*grant\b[^;]*;/gim) ?? [];
    expect(grantLines).toHaveLength(1);
    expect(grantLines[0]).toMatch(
      /grant execute on function public\.get_literature_leaderboard\(\) to authenticated;/i,
    );
    expect(sqlCode).not.toMatch(/service_role/i);
    expect(sqlCode).not.toMatch(/\bgrant\b[^;]*\bto\s+(anon|public|service_role)\b/i);
  });
});

describe("literature-leaderboard.ts", () => {
  it("按本月天数 → 今日已打卡 → 昵称 → user_id 稳定排序并生成连续名次", () => {
    const ranked = buildLeaderboard([
      { user_id: "u-4", display_name: "阿宁", today_checked: true, month_checkins: 2, is_self: false, current_streak: 2 },
      { user_id: "u-3", display_name: "小北", today_checked: true, month_checkins: 5, is_self: false, current_streak: 5 },
      { user_id: "u-2", display_name: " 小北 ", today_checked: false, month_checkins: 5, is_self: true, current_streak: 1 },
      { user_id: "u-6", display_name: "阿宁", today_checked: true, month_checkins: 5, is_self: false, current_streak: 4 },
      { user_id: "u-1", display_name: " 小北 ", today_checked: true, month_checkins: 5, is_self: false, current_streak: 3 },
      { user_id: "u-5", display_name: "   ", today_checked: false, month_checkins: 0, is_self: false, current_streak: 0 },
    ]);

    expect(ranked.map((entry) => entry.userId)).toEqual([
      "u-1",
      "u-3",
      "u-6",
      "u-2",
      "u-4",
      "u-5",
    ]);
    expect(ranked.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ranked[0]).toMatchObject({
      displayName: "小北",
      todayChecked: true,
      monthCheckins: 5,
      currentStreak: 3,
      isSelf: false,
      rank: 1,
    });
    expect(ranked[3]).toMatchObject({
      displayName: "小北",
      todayChecked: false,
      monthCheckins: 5,
      isSelf: true,
      rank: 4,
    });
    expect(ranked[5].displayName).toBe("学习者u5");
  });

  it("只保留白名单字段：非法输入按空处理，数字字符串归一化，不把多余字段带进状态", () => {
    expect(buildLeaderboard(null)).toEqual([]);
    expect(buildLeaderboard({})).toEqual([]);

    const ranked = buildLeaderboard([
      {
        user_id: "u-1",
        display_name: " 小北 ",
        today_checked: true,
        month_checkins: "3",
        is_self: true,
        current_streak: null,
        email: "someone@example.test",
        title: "不应出现在界面上的文献标题",
        literature_id: "DOI-SECRET",
        makeup_note: "private",
      },
      { user_id: "u-1", display_name: "重复用户", month_checkins: 99 },
      { display_name: "缺少 user_id" },
      null,
    ]);

    expect(ranked).toEqual([
      {
        rank: 1,
        userId: "u-1",
        displayName: "小北",
        todayChecked: true,
        monthCheckins: 3,
        isSelf: true,
        currentStreak: 0,
      },
    ]);
  });

  it("摘要统计今日已打卡 X/Y 人并定位自己；空列表返回 0/0", () => {
    const entries = buildLeaderboard([
      { user_id: "me", display_name: "我自己", today_checked: false, month_checkins: 1, is_self: true },
      { user_id: "a", display_name: "甲", today_checked: true, month_checkins: 3, is_self: false },
      { user_id: "b", display_name: "乙", today_checked: false, month_checkins: 3, is_self: false },
      { user_id: "c", display_name: "丙", today_checked: true, month_checkins: 1, is_self: false },
    ]);
    const summary = summarizeLeaderboard(entries);
    expect(summary.total).toBe(4);
    expect(summary.checkedToday).toBe(2);
    expect(summary.self?.userId).toBe("me");
    expect(summary.self?.rank).toBe(4);
    expect(summarizeLeaderboard([])).toEqual({ total: 0, checkedToday: 0, self: null });
  });

  it("昵称 trim 后按 1–20 个 Unicode 字符校验，中文与 emoji 均按 1 个字符计", () => {
    expect(validateNickname("  小明  ")).toEqual({ ok: true, nickname: "小明" });
    expect(validateNickname("a")).toEqual({ ok: true, nickname: "a" });
    expect(validateNickname("一".repeat(20))).toEqual({
      ok: true,
      nickname: "一".repeat(20),
    });
    expect(validateNickname("🎉".repeat(20))).toEqual({
      ok: true,
      nickname: "🎉".repeat(20),
    });
    expect(countCharacters("🎉".repeat(20))).toBe(NICKNAME_MAX_LENGTH);

    const tooLong = validateNickname(` ${"一".repeat(21)} `);
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) {
      expect(tooLong.error).toContain("20");
      expect(tooLong.error).toContain("21");
    }
    const blank = validateNickname("   ");
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.error).toContain("不能为空");
    expect(validateNickname(null).ok).toBe(false);
  });

  it("展示昵称的 trim / 截断 / 回退与数据库规则一致", () => {
    expect(sanitizeDisplayName("  小北  ", "u")).toBe("小北");
    expect(sanitizeDisplayName("一".repeat(25), "u")).toBe("一".repeat(20));
    expect(sanitizeDisplayName("🎉".repeat(25), "u")).toBe("🎉".repeat(20));
    expect(sanitizeDisplayName("  ", "a1b2c3d4-0000-4000-8000-000000000000")).toBe(
      "学习者a1b2",
    );
    expect(fallbackDisplayName("a1b2c3d4-0000-4000-8000-000000000000")).toBe("学习者a1b2");
    expect(fallbackDisplayName("")).toBe("学习者");
  });

  it("缺函数、无权限和普通错误都会给出执行迁移 0007 的提示", () => {
    expect(LEADERBOARD_RPC).toBe("get_literature_leaderboard");
    expect(LEADERBOARD_MIGRATION_FILE).toBe(migrationFile);
    expect(LEADERBOARD_PRIVACY_NOTE).toBe("只共享昵称与打卡统计，不展示文献标题/ID/笔记");

    const missing = leaderboardErrorMessage({
      code: "PGRST202",
      message:
        "Could not find the function public.get_literature_leaderboard without parameters in the schema cache",
    });
    expect(missing).toContain("尚未启用");
    expect(missing).toContain("0007");
    expect(missing).toContain(LEADERBOARD_MIGRATION_FILE);
    expect(leaderboardErrorMessage({ code: "42883" })).toContain("0007");

    const permission = leaderboardErrorMessage({
      code: "42501",
      message: "permission denied for function get_literature_leaderboard",
    });
    expect(permission).toContain("权限");
    expect(permission).toContain("0007");

    const generic = leaderboardErrorMessage(new Error("Failed to fetch"));
    expect(generic).toContain("Failed to fetch");
    expect(generic).toContain("0007");
  });
});

describe("static literature leaderboard wiring", () => {
  const page = readFileSync(
    fileURLToPath(new URL("../src/app/(app)/literature/page.tsx", import.meta.url)),
    "utf8",
  );
  const component = readFileSync(
    fileURLToPath(new URL("../src/components/LiteratureLeaderboard.tsx", import.meta.url)),
    "utf8",
  );

  it("文献页只做最小集成：传入现有 tick，新增/补卡/删除成功后的 tick 递增会触发刷新", () => {
    expect(page).toContain(
      'import LiteratureLeaderboard from "@/components/LiteratureLeaderboard";',
    );
    expect(page).toContain("<LiteratureLeaderboard refreshKey={tick} />");
    // 提交记录（新增/补卡/编辑）与删除成功分支各自都会 setTick；沿用原逻辑，不改日历/弹窗。
    expect(page.match(/setTick\(\(v\) => v \+ 1\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(page).toContain('from("literature_records").insert({');
    expect(page).toContain('from("literature_records").delete()');
  });

  it("组件调用 RPC、用 auth.updateUser 写 display_name，并具备状态/摘要/修改昵称/隐私提示", () => {
    expect(component).toContain("supabase.rpc(LEADERBOARD_RPC)");
    expect(component).toMatch(
      /supabase\.auth\.updateUser\(\{\s*data:\s*\{\s*display_name:\s*result\.nickname\s*\},?\s*\}\)/,
    );
    for (const text of [
      "打卡同伴 · 本月排行",
      "今日已打卡",
      "今日未打卡",
      "修改昵称",
      "刷新",
      "LEADERBOARD_PRIVACY_NOTE",
      "Medal",
      "RefreshCw",
      "CheckCircle2",
      "Circle",
    ]) {
      expect(component).toContain(text);
    }
    expect(component).toContain('import styles from "./LiteratureLeaderboard.module.css";');
    // 只用昵称/统计，不在组件里读取或渲染邮箱。
    expect(component).not.toMatch(/\bemail\b/i);
  });

  it("私有 CSS module 存在，并用换行/窄屏网格避免移动端溢出", () => {
    const cssFile = fileURLToPath(
      new URL("../src/components/LiteratureLeaderboard.module.css", import.meta.url),
    );
    expect(existsSync(cssFile)).toBe(true);
    const css = readFileSync(cssFile, "utf8");
    expect(css).toContain("overflow-wrap: anywhere");
    expect(css).toContain("minmax(0, 1fr)");
    expect(css).toContain("@media (max-width: 640px)");
    expect(css).toContain("grid-template-areas:");
    expect(css).toContain("prefers-reduced-motion");
  });
});
