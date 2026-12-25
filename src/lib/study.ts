import type { LiteratureRecord } from "./types";

export const STUDY_TIMEZONE = "Asia/Shanghai";
export const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;
export const MAKEUP_WINDOW_DAYS = 7;
export const MAKEUP_MONTHLY_LIMIT = 2;

/** 返回指定时刻在上海时区的 YYYY-MM-DD。 */
export function shanghaiDate(value: Date | string | number = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: STUDY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

export function todayShanghai(): string {
  return shanghaiDate(new Date());
}

function dateAtNoon(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

function formatUtcDate(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function addDays(date: string, days: number): string {
  const d = dateAtNoon(date);
  d.setUTCDate(d.getUTCDate() + days);
  return formatUtcDate(d);
}

/** 周一为 0，周日为 6。 */
export function weekdayIndex(date: string): number {
  const jsDay = dateAtNoon(date).getUTCDay();
  return jsDay === 0 ? 6 : jsDay - 1;
}

export function startOfWeek(date: string): string {
  return addDays(date, -weekdayIndex(date));
}

export function weekDates(date: string): string[] {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function monthKey(date: string): string {
  return date.slice(0, 7);
}

export function shiftMonth(year: number, monthIndex: number, delta: number): { year: number; monthIndex: number } {
  const d = new Date(Date.UTC(year, monthIndex + delta, 1));
  return { year: d.getUTCFullYear(), monthIndex: d.getUTCMonth() };
}

/** 返回某月日历格子：前导 null + 日期字符串 + 尾部 null，按周一开头。 */
export function monthGrid(year: number, monthIndex: number): (string | null)[] {
  const first = `${year}-${String(monthIndex + 1).padStart(2, "0")}-01`;
  const nextMonth = shiftMonth(year, monthIndex, 1);
  const nextFirst = `${nextMonth.year}-${String(nextMonth.monthIndex + 1).padStart(2, "0")}-01`;
  const days: string[] = [];
  for (let d = first; d < nextFirst; d = addDays(d, 1)) days.push(d);
  const lead = weekdayIndex(first);
  const cells: (string | null)[] = [...Array(lead).fill(null), ...days];
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function formatZhDate(date: string, options: { year?: boolean; weekday?: boolean; month?: "short" | "long" } = {}): string {
  const d = dateAtNoon(date);
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "UTC",
    year: options.year ? "numeric" : undefined,
    month: options.month ?? "long",
    day: "numeric",
    weekday: options.weekday ? "short" : undefined,
  }).format(d);
}

export function formatZhDateTime(iso: string, includeTime = true): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: STUDY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(includeTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
  }).format(new Date(iso));
}

export function formatLongShanghaiDate(date: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: STUDY_TIMEZONE,
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(dateAtNoon(date));
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function formatDurationText(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  if (m === 0) return `${sec} 秒`;
  return `${m} 分 ${sec} 秒`;
}

/** 连续打卡天数：今天还没打但昨天打了，连续记录仍然延续。补卡算有效打卡日。 */
export function computeStreak(recordDates: Iterable<string>, today: string): number {
  const days = new Set(recordDates);
  let cursor: string;
  if (days.has(today)) cursor = today;
  else if (days.has(addDays(today, -1))) cursor = addDays(today, -1);
  else return 0;
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function monthLitStats(records: Pick<LiteratureRecord, "record_date" | "is_makeup">[], month: string) {
  const inMonth = records.filter((r) => monthKey(r.record_date) === month);
  return {
    total: inMonth.length,
    normal: inMonth.filter((r) => !r.is_makeup).length,
    usedMakeups: inMonth.filter((r) => r.is_makeup).length,
  };
}

export type MakeupCheck = { allowed: boolean; reason?: string };

/** 补卡资格检查：只能补最近 7 天内、今天之前的漏卡，每月最多 2 次，且不能已有记录。 */
export function checkMakeupEligibility(
  date: string,
  today: string,
  records: Pick<LiteratureRecord, "record_date" | "is_makeup">[],
): MakeupCheck {
  if (date >= today) return { allowed: false, reason: date === today ? "今天请直接记录今日文献，无需补卡" : "不能给未来日期补卡" };
  if (date < addDays(today, -MAKEUP_WINDOW_DAYS)) return { allowed: false, reason: "补卡仅限最近 7 天内的漏卡" };
  if (records.some((r) => r.record_date === date)) return { allowed: false, reason: "这一天已经有打卡记录" };
  if (monthLitStats(records, monthKey(date)).usedMakeups >= MAKEUP_MONTHLY_LIMIT) {
    return { allowed: false, reason: "该月补卡次数已用完（每月最多 2 次）" };
  }
  return { allowed: true };
}

export type CalendarDayStatus = "normal" | "makeup" | "missed" | "future" | "today-empty";

export function calendarDayStatus(
  date: string,
  today: string,
  records: Pick<LiteratureRecord, "record_date" | "is_makeup">[],
): CalendarDayStatus {
  const rec = records.find((r) => r.record_date === date);
  if (rec) return rec.is_makeup ? "makeup" : "normal";
  if (date > today) return "future";
  if (date === today) return "today-empty";
  return "missed";
}

export function reviewResultLabel(result: string | null | undefined): string {
  if (result === "known") return "会";
  if (result === "fuzzy") return "模糊";
  if (result === "unknown") return "不会";
  return "新卡";
}

export function truncateText(text: string, length = 88): string {
  const clean = text.replace(/[#*_>`$\[\]()!-]/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= length) return clean;
  return `${clean.slice(0, length).trim()}…`;
}
