/**
 * 文献打卡同伴排行榜的纯逻辑：字段白名单、排序/名次、摘要、昵称校验与错误提示。
 * 不发起网络请求，也不依赖浏览器环境，方便在 node 下做单元测试。
 */

export const LEADERBOARD_RPC = "get_literature_leaderboard";
export const LEADERBOARD_MIGRATION_FILE = "202612270007_literature_leaderboard.sql";
export const LEADERBOARD_MIGRATION_HINT =
  `请先在 Supabase SQL Editor 执行迁移 0007（supabase/migrations/${LEADERBOARD_MIGRATION_FILE}），然后点击刷新。`;
export const LEADERBOARD_PRIVACY_NOTE = "只共享昵称与打卡统计，不展示文献标题/ID/笔记";
export const NICKNAME_MIN_LENGTH = 1;
export const NICKNAME_MAX_LENGTH = 20;

/** RPC 返回并经过白名单收敛后的一行排行。 */
export type LeaderboardEntry = {
  rank: number;
  userId: string;
  displayName: string;
  todayChecked: boolean;
  monthCheckins: number;
  isSelf: boolean;
  currentStreak: number;
};

export type LeaderboardSummary = {
  total: number;
  checkedToday: number;
  self: LeaderboardEntry | null;
};

export type NicknameCheck =
  | { ok: true; nickname: string }
  | { ok: false; error: string };

/** 按 Unicode 码点计数，与 PostgreSQL 的 left()/char_length() 对中文、emoji 的计数一致。 */
export function countCharacters(text: string): number {
  return Array.from(typeof text === "string" ? text : "").length;
}

export function fallbackDisplayName(userId: string): string {
  const compact = (typeof userId === "string" ? userId : "").replace(/-/g, "").trim();
  return `学习者${compact.slice(0, 4)}`;
}

/** 对展示昵称做与数据库一致的兜底：trim、最多 20 个码点、空值回退为“学习者”+ id 前 4 位。 */
export function sanitizeDisplayName(raw: unknown, userId: string): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return fallbackDisplayName(userId);
  const characters = Array.from(text);
  return characters.length > NICKNAME_MAX_LENGTH
    ? characters.slice(0, NICKNAME_MAX_LENGTH).join("")
    : text;
}

/** 稳定排序：本月打卡天数降序 → 今日已打卡优先 → 昵称升序 → user_id 升序。 */
export function compareLeaderboardRows(
  a: Pick<LeaderboardEntry, "monthCheckins" | "todayChecked" | "displayName" | "userId">,
  b: Pick<LeaderboardEntry, "monthCheckins" | "todayChecked" | "displayName" | "userId">,
): number {
  if (a.monthCheckins !== b.monthCheckins) return b.monthCheckins - a.monthCheckins;
  if (a.todayChecked !== b.todayChecked) return a.todayChecked ? -1 : 1;
  if (a.displayName !== b.displayName) return a.displayName < b.displayName ? -1 : 1;
  if (a.userId !== b.userId) return a.userId < b.userId ? -1 : 1;
  return 0;
}

function toCount(value: unknown): number {
  const numeric =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
}

/**
 * 把 RPC 的原始结果收敛成白名单字段，重新稳定排序后赋名次（1..N）。
 * 即使数据库意外多返回了字段，也不会进入组件状态；非数组/非法行按空处理。
 */
export function buildLeaderboard(raw: unknown): LeaderboardEntry[] {
  if (!Array.isArray(raw)) return [];
  const rows: Omit<LeaderboardEntry, "rank">[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const source = item as Record<string, unknown>;
    const userId = typeof source.user_id === "string" ? source.user_id : "";
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    rows.push({
      userId,
      displayName: sanitizeDisplayName(source.display_name, userId),
      todayChecked: source.today_checked === true,
      monthCheckins: toCount(source.month_checkins),
      isSelf: source.is_self === true,
      currentStreak: toCount(source.current_streak),
    });
  }
  rows.sort(compareLeaderboardRows);
  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}

/** 今日已打卡 X/Y 人，以及自己的排行行。 */
export function summarizeLeaderboard(entries: readonly LeaderboardEntry[]): LeaderboardSummary {
  let checkedToday = 0;
  let self: LeaderboardEntry | null = null;
  for (const entry of entries) {
    if (entry.todayChecked) checkedToday += 1;
    if (entry.isSelf && !self) self = entry;
  }
  return { total: entries.length, checkedToday, self };
}

/** 昵称规则：trim 后 1–20 个字符（按 Unicode 码点计数）。 */
export function validateNickname(raw: unknown): NicknameCheck {
  const nickname = typeof raw === "string" ? raw.trim() : "";
  const length = countCharacters(nickname);
  if (length < NICKNAME_MIN_LENGTH) {
    return { ok: false, error: `昵称不能为空，请填写 ${NICKNAME_MIN_LENGTH}–${NICKNAME_MAX_LENGTH} 个字符。` };
  }
  if (length > NICKNAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `昵称最多 ${NICKNAME_MAX_LENGTH} 个字符，当前 ${length} 个，请精简后再保存。`,
    };
  }
  return { ok: true, nickname };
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

/** 迁移 0007 尚未执行时，PostgREST 会报 PGRST202 / 42883 或 schema cache 找不到函数。 */
export function isMissingLeaderboardRpc(error: unknown): boolean {
  const code = errorField(error, "code");
  if (code === "PGRST202" || code === "42883") return true;
  const text = `${errorText(error)} ${errorField(error, "details")} ${errorField(error, "hint")}`;
  if (/could not find the function|schema cache/i.test(text)) return true;
  return new RegExp(
    `function\\s+["']?public\\.${LEADERBOARD_RPC}["']?.*does not exist`,
    "i",
  ).test(text);
}

function isPermissionError(error: unknown): boolean {
  return errorField(error, "code") === "42501" || /permission denied/i.test(errorText(error));
}

/** 所有排行榜错误都带上“执行迁移 0007”的提示；缺函数/无权限时给出更具体的说明。 */
export function leaderboardErrorMessage(error: unknown): string {
  const detail = errorText(error);
  if (isMissingLeaderboardRpc(error)) {
    return `排行榜功能尚未启用：数据库里还没有排行榜函数。${LEADERBOARD_MIGRATION_HINT}`;
  }
  if (isPermissionError(error)) {
    return `暂时没有读取排行榜的权限（${detail || "permission denied"}）。${LEADERBOARD_MIGRATION_HINT}`;
  }
  return `读取排行榜失败：${detail || "网络或数据库暂时没有响应"}。${LEADERBOARD_MIGRATION_HINT}`;
}
