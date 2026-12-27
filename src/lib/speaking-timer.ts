/**
 * 口语计时练习的纯逻辑：计时、快照选择、记录收敛、上海时区时间与错误提示。
 * 不发起网络请求，也不依赖浏览器环境，方便在 node 下做单元测试。
 */

export const TIMED_SESSIONS_TABLE = "speaking_timed_sessions";
export const TIMED_SESSIONS_MIGRATION_FILE = "202612270008_speaking_timed_sessions.sql";
export const FREE_PRACTICE_SNAPSHOT = "自由口语练习";
export const SNAPSHOT_MAX_LENGTH = 1000;
export const DURATION_MIN_SECONDS = 1;
export const DURATION_MAX_SECONDS = 86400;
export const TIMED_SESSIONS_HISTORY_LIMIT = 20;
export const TIMER_TICK_MS = 250;
export const SNAPSHOT_SUMMARY_MAX_LENGTH = 64;
export const SPEAKING_TIMER_TIMEZONE = "Asia/Shanghai";

export type SpeakingTimerMode = "question" | "free";
export type SpeakingTimerQuestion = { id: string; question: string };

/** 开始计时那一刻确定的快照：之后切题或改模式都不会影响本次记录。 */
export type SpeakingTimerSubject = {
  mode: SpeakingTimerMode;
  questionId: string | null;
  snapshot: string;
};

export type SpeakingTimerPayload = {
  question_id: string | null;
  question_snapshot: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
};

export type SpeakingTimedSession = {
  id: string;
  question_id: string | null;
  question_snapshot: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  created_at: string;
};

export type TimedSessionAction = "load" | "save" | "delete";

const ACTION_LABEL: Record<TimedSessionAction, string> = {
  load: "读取",
  save: "保存",
  delete: "删除",
};

function migrationHint(action: TimedSessionAction): string {
  const followUp =
    action === "save"
      ? "完成后重试“结束并记录”"
      : action === "delete"
        ? "完成后重试删除"
        : "完成后点击刷新";
  return `请执行迁移 0008（supabase/migrations/${TIMED_SESSIONS_MIGRATION_FILE}，在 Supabase SQL Editor 中运行），${followUp}。`;
}

export const TIMED_SESSIONS_MIGRATION_HINT = migrationHint("load");

/** 按 Unicode 码点截断，与 PostgreSQL char_length() 对中文、emoji 的计数一致。 */
function truncateCharacters(text: string, max: number): string {
  const characters = Array.from(text);
  return characters.length > max ? characters.slice(0, max).join("") : text;
}

/**
 * 决定本次计时绑定哪道题：
 * - 用户选择“跟当前题目”且当前题目有效 → 绑定该题，快照做 trim 并截到 1000 字符；
 * - 主动选自由练习、没有可选题目或题目文本为空 → 自由口语练习（question_id 为 null）。
 */
export function resolveTimerSubject(
  mode: SpeakingTimerMode,
  question: SpeakingTimerQuestion | null | undefined,
): SpeakingTimerSubject {
  const id = question && typeof question.id === "string" ? question.id.trim() : "";
  const text = question && typeof question.question === "string" ? question.question.trim() : "";
  if (mode === "question" && id && text) {
    return {
      mode: "question",
      questionId: id,
      snapshot: truncateCharacters(text, SNAPSHOT_MAX_LENGTH),
    };
  }
  return { mode: "free", questionId: null, snapshot: FREE_PRACTICE_SNAPSHOT };
}

/** 对传入的快照再兜底一次，保证写库字段满足 1–1000 字符约束。 */
export function normalizeTimerSubject(subject: SpeakingTimerSubject): SpeakingTimerSubject {
  const id = subject.mode === "question" && typeof subject.questionId === "string" ? subject.questionId.trim() : "";
  const text = typeof subject.snapshot === "string" ? subject.snapshot.trim() : "";
  if (id && text) {
    return {
      mode: "question",
      questionId: id,
      snapshot: truncateCharacters(text, SNAPSHOT_MAX_LENGTH),
    };
  }
  return { mode: "free", questionId: null, snapshot: FREE_PRACTICE_SNAPSHOT };
}

function clockFromSeconds(totalSeconds: number): string {
  const seconds = Math.min(DURATION_MAX_SECONDS, Math.max(0, Math.floor(totalSeconds)));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/** 运行中的计时显示（mm:ss）。不足 1 秒显示 00:00，超过 24 小时封顶 1440:00。 */
export function formatTimerClock(elapsedMs: number): string {
  const safeMs = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  return clockFromSeconds(Math.floor(safeMs / 1000));
}

/** 历史记录里的时长显示（mm:ss）。 */
export function formatSessionDuration(durationSeconds: number): string {
  return clockFromSeconds(Number.isFinite(durationSeconds) ? durationSeconds : 0);
}

/**
 * 实际练习秒数：向上取整、至少 1 秒、最多 86400 秒，与数据库 check 约束一致。
 * 时钟回拨或非法时间按 1 秒处理，绝不写入 0。
 */
export function elapsedSeconds(startedAtMs: number, endedAtMs: number): number {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) return DURATION_MIN_SECONDS;
  const diffMs = Math.max(0, endedAtMs - startedAtMs);
  return Math.min(DURATION_MAX_SECONDS, Math.max(DURATION_MIN_SECONDS, Math.ceil(diffMs / 1000)));
}

/**
 * 生成写入 public.speaking_timed_sessions 的 payload。
 * ended_at 会被夹在 [started_at, started_at + 86400 秒] 之间，保证 ended_at >= started_at
 * 且 duration_seconds 与时间区间一致；user_id 由数据库 auth.uid() 默认值填充。
 */
export function buildTimedSessionPayload(
  subject: SpeakingTimerSubject,
  startedAtMs: number,
  endedAtMs: number,
): SpeakingTimerPayload {
  const startedAt = Number.isFinite(startedAtMs) ? Math.trunc(startedAtMs) : 0;
  const rawEndedAt = Number.isFinite(endedAtMs) ? Math.trunc(endedAtMs) : startedAt;
  const maxEndedAt = startedAt + DURATION_MAX_SECONDS * 1000;
  const endedAt = Math.min(Math.max(startedAt, rawEndedAt), maxEndedAt);
  const normalized = normalizeTimerSubject(subject);
  return {
    question_id: normalized.mode === "question" ? normalized.questionId : null,
    question_snapshot: normalized.snapshot,
    started_at: new Date(startedAt).toISOString(),
    ended_at: new Date(endedAt).toISOString(),
    duration_seconds: elapsedSeconds(startedAt, endedAt),
  };
}

/** 历史记录时间统一显示为上海时区的 YYYY-MM-DD HH:mm。 */
export function formatShanghaiDateTime(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: SPEAKING_TIMER_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

/** 历史列表里的题目摘要：压缩空白、按码点截断并加省略号。 */
export function truncateSnapshot(raw: unknown, max = SNAPSHOT_SUMMARY_MAX_LENGTH): string {
  const text = (typeof raw === "string" ? raw : "").replace(/\s+/g, " ").trim();
  const limit = Math.max(1, Math.floor(Number.isFinite(max) ? max : SNAPSHOT_SUMMARY_MAX_LENGTH));
  const characters = Array.from(text);
  if (characters.length <= limit) return text;
  return `${characters.slice(0, limit).join("").trimEnd()}…`;
}

/**
 * 把查询结果收敛为白名单字段，过滤无效/重复行；
 * 按 created_at 倒序并只保留最近 20 条（数据库查询同样做了排序与 limit）。
 */
export function buildTimedSessions(raw: unknown): SpeakingTimedSession[] {
  if (!Array.isArray(raw)) return [];
  const rows: SpeakingTimedSession[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const source = item as Record<string, unknown>;
    const id = typeof source.id === "string" ? source.id : "";
    const snapshot =
      typeof source.question_snapshot === "string" ? source.question_snapshot.trim() : "";
    const startedAt = typeof source.started_at === "string" ? source.started_at : "";
    const endedAt = typeof source.ended_at === "string" ? source.ended_at : "";
    const createdAt = typeof source.created_at === "string" ? source.created_at : "";
    const rawDuration =
      typeof source.duration_seconds === "number"
        ? source.duration_seconds
        : Number(source.duration_seconds);
    if (!id || seen.has(id) || !snapshot || !startedAt || !endedAt || !createdAt) continue;
    if (!Number.isFinite(rawDuration)) continue;
    const duration = Math.round(rawDuration);
    if (duration < DURATION_MIN_SECONDS || duration > DURATION_MAX_SECONDS) continue;
    seen.add(id);
    rows.push({
      id,
      question_id:
        typeof source.question_id === "string" && source.question_id.trim()
          ? source.question_id
          : null,
      question_snapshot: truncateCharacters(snapshot, SNAPSHOT_MAX_LENGTH),
      started_at: startedAt,
      ended_at: endedAt,
      duration_seconds: duration,
      created_at: createdAt,
    });
  }
  rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return rows.slice(0, TIMED_SESSIONS_HISTORY_LIMIT);
}

/** 读取 Error / Supabase PostgrestError 等对象上的可读错误文本。 */
export function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  if (typeof error === "string" && error.trim()) return error;
  return "";
}

function errorField(error: unknown, field: "code" | "details" | "hint"): string {
  if (!error || typeof error !== "object" || !(field in error)) return "";
  const value = (error as Record<string, unknown>)[field];
  return typeof value === "string" ? value : "";
}

/** 迁移 0008 尚未执行时，PostgREST 会报 PGRST205 / 42P01，或提示表不在 schema cache 中。 */
export function isMissingTimedSessionsTable(error: unknown): boolean {
  const code = errorField(error, "code");
  if (code === "PGRST205" || code === "42P01") return true;
  const text = `${errorText(error)} ${errorField(error, "details")} ${errorField(error, "hint")}`;
  return /could not find the table|relation\s+["']?(?:public\.)?speaking_timed_sessions["']?\s+does not exist/i.test(
    text,
  );
}

function isPermissionError(error: unknown): boolean {
  return errorField(error, "code") === "42501" || /permission denied/i.test(errorText(error));
}

/**
 * 计时记录相关错误统一转为可读提示：
 * 表缺失/无权限时明确写出“请执行迁移 0008”；保存失败时说明计时仍在继续。
 */
export function timedSessionsErrorMessage(
  error: unknown,
  action: TimedSessionAction = "load",
): string {
  const detail = errorText(error);
  const label = ACTION_LABEL[action];
  if (isMissingTimedSessionsTable(error) || isPermissionError(error)) {
    const reason = isMissingTimedSessionsTable(error)
      ? "数据库里还没有口语计时记录表"
      : `没有${label}计时记录的权限（${detail || "permission denied"}）`;
    const tail =
      action === "save" ? "本次计时仍在继续，迁移后重试“结束并记录”即可。" : "";
    return `计时记录暂时不可用：${reason}。${migrationHint(action)}${tail}`;
  }
  const reason = detail || "网络或数据库暂时没有响应";
  if (action === "save") {
    return `保存计时记录失败：${reason}。本次计时仍在继续，可稍后重试“结束并记录”。`;
  }
  return `${label}计时记录失败：${reason}。`;
}
