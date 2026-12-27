import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DURATION_MAX_SECONDS,
  FREE_PRACTICE_SNAPSHOT,
  SNAPSHOT_MAX_LENGTH,
  TIMED_SESSIONS_HISTORY_LIMIT,
  TIMED_SESSIONS_MIGRATION_FILE,
  TIMED_SESSIONS_MIGRATION_HINT,
  TIMED_SESSIONS_TABLE,
  buildTimedSessionPayload,
  buildTimedSessions,
  elapsedSeconds,
  formatSessionDuration,
  formatShanghaiDateTime,
  formatTimerClock,
  isMissingTimedSessionsTable,
  normalizeTimerSubject,
  resolveTimerSubject,
  timedSessionsErrorMessage,
  truncateSnapshot,
} from "../src/lib/speaking-timer";

const sql = readFileSync(
  fileURLToPath(
    new URL(`../supabase/migrations/${TIMED_SESSIONS_MIGRATION_FILE}`, import.meta.url),
  ),
  "utf8",
);
/** 去掉 `--` 行注释后再做结构性断言，避免说明文字被误判为可执行 SQL。 */
const sqlCode = sql
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const compactSql = sqlCode.replace(/\s+/g, " ").toLowerCase();

function sqlTargets(pattern: RegExp): string[] {
  return [...sqlCode.matchAll(pattern)].map((match) => match[1].toLowerCase());
}

describe("202612270008 speaking timed sessions migration", () => {
  it("新建 public.speaking_timed_sessions，字段、默认值与 check 约束符合约定", () => {
    expect(TIMED_SESSIONS_TABLE).toBe("speaking_timed_sessions");
    expect(compactSql).toContain(
      "create table if not exists public.speaking_timed_sessions",
    );
    expect(compactSql).toContain("id uuid primary key default gen_random_uuid()");
    expect(compactSql).toContain(
      "user_id uuid not null default auth.uid() references auth.users(id) on delete cascade",
    );
    expect(compactSql).toContain(
      "question_id text references public.speaking_questions(id) on delete set null",
    );
    expect(compactSql).toContain(
      "question_snapshot text not null check (char_length(btrim(question_snapshot)) between 1 and 1000)",
    );
    expect(compactSql).toContain("started_at timestamptz not null");
    expect(compactSql).toContain("ended_at timestamptz not null");
    expect(compactSql).toContain(
      "duration_seconds integer not null check (duration_seconds between 1 and 86400)",
    );
    expect(compactSql).toContain("created_at timestamptz not null default now()");
    expect(compactSql).toContain("check (ended_at >= started_at)");
  });

  it("建立 (user_id, created_at desc) 索引并启用 RLS", () => {
    expect(compactSql).toContain(
      "create index if not exists speaking_timed_sessions_user_time_idx on public.speaking_timed_sessions(user_id, created_at desc)",
    );
    expect(compactSql).toContain(
      "alter table public.speaking_timed_sessions enable row level security",
    );
  });

  it("只给 authenticated 本人 select / insert / delete 三条策略，不提供 update", () => {
    expect(sqlCode.match(/\bcreate\s+policy\b/gi) ?? []).toHaveLength(3);
    expect(compactSql).toMatch(
      /create policy "speaking_timed_sessions_select_own" on public\.speaking_timed_sessions for select to authenticated using \(\(select auth\.uid\(\)\) = user_id\)/,
    );
    expect(compactSql).toMatch(
      /create policy "speaking_timed_sessions_insert_own" on public\.speaking_timed_sessions for insert to authenticated with check \(\(select auth\.uid\(\)\) = user_id\)/,
    );
    expect(compactSql).toMatch(
      /create policy "speaking_timed_sessions_delete_own" on public\.speaking_timed_sessions for delete to authenticated using \(\(select auth\.uid\(\)\) = user_id\)/,
    );
    expect(sqlCode).not.toMatch(/\bfor\s+update\b/i);
    expect(compactSql).not.toContain(" with check (true)");
    expect(compactSql).not.toContain(" using (true)");
  });

  it("只授权 select / insert / delete 给 authenticated，收回 anon，不涉及 update 或 service_role", () => {
    const grantLines = sqlCode.match(/^\s*grant\b[^;]*;/gim) ?? [];
    expect(grantLines).toHaveLength(1);
    expect(grantLines[0]).toMatch(
      /grant select, insert, delete on public\.speaking_timed_sessions to authenticated;/i,
    );
    expect(sqlCode).not.toMatch(/\bgrant\b[^;]*\bupdate\b/i);
    expect(compactSql).toMatch(
      /revoke all on public\.speaking_timed_sessions from anon;/,
    );
    expect(sqlCode).not.toMatch(/service_role/i);
    expect(sqlCode).not.toMatch(/\bgrant\b[^;]*\bto\s+(anon|public)\b/i);
  });

  it("迁移可重复执行，且只创建/修改自己的表", () => {
    expect(sqlCode.match(/^\s*create\s+table\b/gim) ?? []).toHaveLength(1);
    expect(compactSql).toContain("create table if not exists public.speaking_timed_sessions");
    expect(sqlCode.match(/^\s*create\s+index\b/gim) ?? []).toHaveLength(1);
    expect(compactSql).toContain("create index if not exists");
    expect(sqlCode.match(/^\s*drop\s+policy\s+if\s+exists\b/gim) ?? []).toHaveLength(3);
    expect(sqlTargets(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?([\w.]+)/gi)).toEqual([
      "public.speaking_timed_sessions",
    ]);
    expect(
      sqlTargets(/\bcreate\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?\w+\s+on\s+([\w.]+)/gi),
    ).toEqual(["public.speaking_timed_sessions"]);
    expect(sqlTargets(/\balter\s+table\s+([\w.]+)/gi)).toEqual([
      "public.speaking_timed_sessions",
    ]);
    expect(sqlTargets(/\bcreate\s+policy\s+"[^"]+"\s+on\s+([\w.]+)/gi)).toEqual([
      "public.speaking_timed_sessions",
      "public.speaking_timed_sessions",
      "public.speaking_timed_sessions",
    ]);
    expect(sqlCode).not.toMatch(/\b(drop\s+table|truncate|insert\s+into)\b/i);
  });
});

describe("speaking-timer 纯函数", () => {
  it("跟当前题目时绑定题目并截断到 1000 字符；自由/无题时回退自由练习", () => {
    const question = { id: "q-1", question: "  Tell me about yourself.  " };
    expect(resolveTimerSubject("question", question)).toEqual({
      mode: "question",
      questionId: "q-1",
      snapshot: "Tell me about yourself.",
    });
    expect(resolveTimerSubject("free", question)).toEqual({
      mode: "free",
      questionId: null,
      snapshot: FREE_PRACTICE_SNAPSHOT,
    });
    expect(resolveTimerSubject("question", null)).toEqual({
      mode: "free",
      questionId: null,
      snapshot: FREE_PRACTICE_SNAPSHOT,
    });
    expect(resolveTimerSubject("question", { id: "q-2", question: "   " })).toEqual({
      mode: "free",
      questionId: null,
      snapshot: FREE_PRACTICE_SNAPSHOT,
    });
    expect(resolveTimerSubject("question", { id: "  ", question: "Hello" })).toEqual({
      mode: "free",
      questionId: null,
      snapshot: FREE_PRACTICE_SNAPSHOT,
    });

    const resolved = resolveTimerSubject("question", {
      id: "q-3",
      question: "😀".repeat(SNAPSHOT_MAX_LENGTH + 5),
    });
    expect(resolved.mode).toBe("question");
    expect(resolved.questionId).toBe("q-3");
    expect(Array.from(resolved.snapshot)).toHaveLength(SNAPSHOT_MAX_LENGTH);
  });

  it("normalizeTimerSubject 对空快照/空题目 ID 再次兜底为自由练习", () => {
    expect(
      normalizeTimerSubject({ mode: "question", questionId: "", snapshot: "Hello" }),
    ).toEqual({ mode: "free", questionId: null, snapshot: FREE_PRACTICE_SNAPSHOT });
    expect(
      normalizeTimerSubject({ mode: "question", questionId: "q-1", snapshot: "   " }),
    ).toEqual({ mode: "free", questionId: null, snapshot: FREE_PRACTICE_SNAPSHOT });
    expect(
      normalizeTimerSubject({ mode: "free", questionId: "q-1", snapshot: "ignored" }),
    ).toEqual({ mode: "free", questionId: null, snapshot: FREE_PRACTICE_SNAPSHOT });
    expect(
      normalizeTimerSubject({ mode: "question", questionId: "q-1", snapshot: " Hello " }),
    ).toEqual({ mode: "question", questionId: "q-1", snapshot: "Hello" });
  });

  it("运行中的计时显示 mm:ss，历史时长同样用 mm:ss", () => {
    expect(formatTimerClock(0)).toBe("00:00");
    expect(formatTimerClock(999)).toBe("00:00");
    expect(formatTimerClock(1000)).toBe("00:01");
    expect(formatTimerClock(59_999)).toBe("00:59");
    expect(formatTimerClock(60_000)).toBe("01:00");
    expect(formatTimerClock(135_000)).toBe("02:15");
    expect(formatTimerClock(86_400_000)).toBe("1440:00");
    expect(formatTimerClock(999_999_999)).toBe("1440:00");
    expect(formatTimerClock(-1)).toBe("00:00");
    expect(formatTimerClock(Number.NaN)).toBe("00:00");

    expect(formatSessionDuration(135)).toBe("02:15");
    expect(formatSessionDuration(59)).toBe("00:59");
    expect(formatSessionDuration(86_400)).toBe("1440:00");
    expect(formatSessionDuration(Number.POSITIVE_INFINITY)).toBe("00:00");
  });

  it("实际秒数向上取整、至少 1 秒、最多 86400 秒，与数据库 check 一致", () => {
    expect(elapsedSeconds(0, 0)).toBe(1);
    expect(elapsedSeconds(0, 1)).toBe(1);
    expect(elapsedSeconds(1000, 999)).toBe(1);
    expect(elapsedSeconds(0, 1000)).toBe(1);
    expect(elapsedSeconds(0, 1001)).toBe(2);
    expect(elapsedSeconds(0, 135_000)).toBe(135);
    expect(elapsedSeconds(0, 86_400_000)).toBe(86_400);
    expect(elapsedSeconds(0, 86_500_000)).toBe(86_400);
    expect(elapsedSeconds(Number.NaN, 1000)).toBe(1);
    expect(elapsedSeconds(1000, Number.NaN)).toBe(1);
    expect(DURATION_MAX_SECONDS).toBe(86400);
  });

  it("生成 payload：绑定题目/自由练习、起止时间 ISO、1–86400 秒且不含 user_id", () => {
    const start = Date.parse("2026-12-27T09:00:00.000Z");
    const questionSubject = resolveTimerSubject("question", {
      id: "q-1",
      question: "Why oncology?",
    });
    const payload = buildTimedSessionPayload(questionSubject, start, start + 134_001);
    expect(payload).toEqual({
      question_id: "q-1",
      question_snapshot: "Why oncology?",
      started_at: "2026-12-27T09:00:00.000Z",
      ended_at: "2026-12-27T09:02:14.001Z",
      duration_seconds: 135,
    });
    expect("user_id" in payload).toBe(false);

    const freePayload = buildTimedSessionPayload(
      resolveTimerSubject("free", { id: "q-1", question: "Why oncology?" }),
      start,
      start + 200,
    );
    expect(freePayload).toMatchObject({
      question_id: null,
      question_snapshot: FREE_PRACTICE_SNAPSHOT,
      duration_seconds: 1,
    });

    const capped = buildTimedSessionPayload(
      questionSubject,
      start,
      start + (DURATION_MAX_SECONDS + 100) * 1000,
    );
    expect(capped.duration_seconds).toBe(DURATION_MAX_SECONDS);
    expect(Date.parse(capped.ended_at) - Date.parse(capped.started_at)).toBe(
      DURATION_MAX_SECONDS * 1000,
    );

    const rollback = buildTimedSessionPayload(questionSubject, start, start - 5000);
    expect(rollback.ended_at).toBe(rollback.started_at);
    expect(rollback.duration_seconds).toBe(1);
    expect(Date.parse(rollback.ended_at)).toBeGreaterThanOrEqual(Date.parse(rollback.started_at));
  });

  it("历史时间按上海时区显示为 YYYY-MM-DD HH:mm", () => {
    expect(formatShanghaiDateTime("2026-12-27T09:08:00.000Z")).toBe("2026-12-27 17:08");
    expect(formatShanghaiDateTime("2026-12-31T16:30:00.000Z")).toBe("2027-01-01 00:30");
    expect(formatShanghaiDateTime("not-a-date")).toBe("时间未知");
  });

  it("题目摘要压缩空白并按码点截断", () => {
    expect(truncateSnapshot("  Tell   me\nabout yourself.  ")).toBe("Tell me about yourself.");
    expect(truncateSnapshot("a".repeat(80), 10)).toBe("aaaaaaaaaa…");
    expect(Array.from(truncateSnapshot("😀".repeat(10), 4))).toEqual([
      "😀",
      "😀",
      "😀",
      "😀",
      "…",
    ]);
    expect(truncateSnapshot("hello", 3)).toBe("hel…");
    expect(truncateSnapshot(null)).toBe("");
    expect(truncateSnapshot(123)).toBe("");
  });

  it("历史记录收敛为白名单字段、过滤无效/重复行、按 created_at 倒序并限制 20 条", () => {
    const base = {
      started_at: "2026-12-27T00:00:00.000Z",
      ended_at: "2026-12-27T00:01:05.000Z",
      duration_seconds: 65,
    };
    const rows = buildTimedSessions([
      { id: "a", user_id: "secret", question_id: "q-1", question_snapshot: " Q1 ", ...base, created_at: "2026-12-27T01:00:00.000Z" },
      { id: "a", user_id: "secret", question_id: "q-1", question_snapshot: "dup", ...base, created_at: "2026-12-27T03:00:00.000Z" },
      { id: "b", question_id: null, question_snapshot: "short", ...base, duration_seconds: 0, created_at: "2026-12-27T04:00:00.000Z" },
      { id: "c", question_id: null, question_snapshot: "long", ...base, duration_seconds: 86_401, created_at: "2026-12-27T05:00:00.000Z" },
      { id: "d", question_id: "", question_snapshot: " 自由口语练习 ", ...base, created_at: "2026-12-27T02:00:00.000Z" },
      { id: "", question_id: null, question_snapshot: "no id", ...base, created_at: "2026-12-27T06:00:00.000Z" },
      { id: "e", question_id: null, question_snapshot: "   ", ...base, created_at: "2026-12-27T07:00:00.000Z" },
      null,
      "nope",
    ]);

    expect(rows.map((row) => row.id)).toEqual(["d", "a"]);
    expect(rows[0]).toMatchObject({
      id: "d",
      question_id: null,
      question_snapshot: FREE_PRACTICE_SNAPSHOT,
      duration_seconds: 65,
    });
    expect(rows[1]).toMatchObject({
      id: "a",
      question_id: "q-1",
      question_snapshot: "Q1",
    });
    expect(rows[0]).not.toHaveProperty("user_id");

    const many = Array.from({ length: 25 }, (_, index) => ({
      id: `row-${index}`,
      question_id: null,
      question_snapshot: FREE_PRACTICE_SNAPSHOT,
      started_at: "2026-12-27T00:00:00.000Z",
      ended_at: "2026-12-27T00:00:10.000Z",
      duration_seconds: 10,
      created_at: new Date(Date.UTC(2026, 11, 27, 0, index)).toISOString(),
    }));
    const limited = buildTimedSessions(many);
    expect(limited).toHaveLength(TIMED_SESSIONS_HISTORY_LIMIT);
    expect(limited.map((row) => row.id)).toEqual(
      Array.from({ length: TIMED_SESSIONS_HISTORY_LIMIT }, (_, index) => `row-${24 - index}`),
    );
    expect(buildTimedSessions(null)).toEqual([]);
    expect(buildTimedSessions("nope")).toEqual([]);
  });

  it("迁移未执行时明确提示执行迁移 0008，并区分读取/保存/删除及普通失败", () => {
    const missingByCode = {
      code: "PGRST205",
      message: "Could not find the table 'public.speaking_timed_sessions' in the schema cache",
    };
    expect(isMissingTimedSessionsTable(missingByCode)).toBe(true);
    expect(
      isMissingTimedSessionsTable({
        code: "42P01",
        message: 'relation "public.speaking_timed_sessions" does not exist',
      }),
    ).toBe(true);
    expect(
      isMissingTimedSessionsTable({ code: "23505", message: "duplicate key value" }),
    ).toBe(false);

    expect(TIMED_SESSIONS_MIGRATION_HINT).toContain("请执行迁移 0008");
    expect(TIMED_SESSIONS_MIGRATION_HINT).toContain(TIMED_SESSIONS_MIGRATION_FILE);

    const loadMessage = timedSessionsErrorMessage(missingByCode, "load");
    expect(loadMessage).toContain("请执行迁移 0008");
    expect(loadMessage).toContain("点击刷新");

    const saveMessage = timedSessionsErrorMessage(missingByCode, "save");
    expect(saveMessage).toContain("请执行迁移 0008");
    expect(saveMessage).toContain("本次计时仍在继续");

    const saveNetwork = timedSessionsErrorMessage(new Error("Failed to fetch"), "save");
    expect(saveNetwork).toContain("Failed to fetch");
    expect(saveNetwork).toContain("本次计时仍在继续");
    expect(saveNetwork).not.toContain("迁移 0008");

    const deleteMessage = timedSessionsErrorMessage(
      { code: "42501", message: "permission denied" },
      "delete",
    );
    expect(deleteMessage).toContain("请执行迁移 0008");
    expect(deleteMessage).toContain("删除计时记录的权限");

    expect(timedSessionsErrorMessage({ message: "network down" }, "load")).toBe(
      "读取计时记录失败：network down。",
    );
    expect(timedSessionsErrorMessage(null, "load")).toBe(
      "读取计时记录失败：网络或数据库暂时没有响应。",
    );
  });
});
