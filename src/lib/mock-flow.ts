/**
 * 纯静态模拟面试的纯函数部分：计时、抽题、追问状态转换与静态路由。
 *
 * 这里不依赖浏览器、Supabase 或 AI，便于 Vitest 直接覆盖；
 * 真正的数据读写与 AI 调用在 `mock-client.ts`。
 */
import {
  MAX_MOCK_QUESTIONS,
  MIN_MOCK_QUESTIONS,
  MOCK_TOTAL_QUESTION_LIMIT,
  type MockMode,
} from "./constants";
import type { FollowupItem, MockPhase } from "./types";

/** 与旧 API 路由保持一致的回答长度上限。 */
export const MAX_MOCK_ANSWER_LENGTH = 6000;

const MOCK_SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AnsweringPhase = "main_answering" | "followup_answering";

/**
 * 按秒向下取整的经过时间；无效时间或未来时间返回 0。
 * 旧 API 用服务器 Date.now()；静态站没有服务器计时，调用方传入当前浏览器时间。
 */
export function elapsedSeconds(since: string | null | undefined, nowMs: number = Date.now()): number {
  if (!since) return 0;
  const started = new Date(since).getTime();
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, Math.floor((nowMs - started) / 1000));
}

export function parseMockMode(value: unknown): MockMode | null {
  return value === "stress" ? "stress" : value === "gentle" ? "gentle" : null;
}

/** 题数校验：仅接受 3–10 的整数（与旧 API 的 Number(...) 行为一致，允许数字字符串）。 */
export function parseMockQuestionCount(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const count = Number(value);
  if (!Number.isInteger(count) || count < MIN_MOCK_QUESTIONS || count > MAX_MOCK_QUESTIONS) return null;
  return count;
}

/** `begin_answer` 的合法起始状态与目标状态；其他阶段不允许开始作答。 */
export function answeringPhaseAfterBegin(phase: MockPhase | string): AnsweringPhase | null {
  if (phase === "main_thinking") return "main_answering";
  if (phase === "followup_thinking") return "followup_answering";
  return null;
}

/** Fisher–Yates 均匀随机，不修改原数组（与旧创建场次 API 的抽题算法一致）。 */
export function pickRandomQuestions<T>(
  pool: readonly T[],
  count: number,
  random: () => number = Math.random,
): T[] {
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const raw = Math.floor(random() * (i + 1));
    const j = Math.min(i, Math.max(0, raw));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, Math.max(0, count));
}

/** 主答提交成功后，第 1 轮追问的初始记录。 */
export function firstFollowups(prompt: string): FollowupItem[] {
  return [{ round: 1, prompt, answer: null, feedback: null }];
}

/** 把本轮回答写入追问历史，并清空该轮旧反馈（等待 AI 新反馈）。 */
export function withFollowupAnswer(
  followups: readonly FollowupItem[],
  round: number,
  answer: string,
): FollowupItem[] {
  return followups.map((item) => (item.round === round ? { ...item, answer, feedback: null } : { ...item }));
}

/** 把 AI 对本轮回答的反馈写入追问历史。 */
export function withFollowupFeedback(
  followups: readonly FollowupItem[],
  round: number,
  feedback: string,
): FollowupItem[] {
  return followups.map((item) => (item.round === round ? { ...item, feedback } : { ...item }));
}

/** 非最后一轮追问时，追加下一轮待回答的问题。 */
export function appendNextFollowup(
  followups: readonly FollowupItem[],
  round: number,
  prompt: string,
): FollowupItem[] {
  return [
    ...followups.map((item) => ({ ...item })),
    { round: round + 1, prompt, answer: null, feedback: null },
  ];
}

/** 第 3 轮（或更晚，防御性处理）追问后进入整题收束。 */
export function isFinalFollowupRound(round: number): boolean {
  return round >= MOCK_TOTAL_QUESTION_LIMIT;
}

/** 当前题完成后是否已是本场最后一题（与旧 API 的 nextPosition >= question_count 一致）。 */
export function isLastMockQuestion(position: number, questionCount: number): boolean {
  return position + 1 >= questionCount;
}

export function isMockSessionId(value: string | null | undefined): boolean {
  return typeof value === "string" && MOCK_SESSION_ID_PATTERN.test(value.trim());
}

export type MockSessionStatusTone = "progress" | "completed" | "abandoned";

/** 模拟场次状态的中文标签；未知状态按进行中兜底。 */
export function mockSessionStatusLabel(status: string): string {
  if (status === "completed") return "已完成";
  if (status === "abandoned") return "已终止";
  return "进行中";
}

/** 状态对应的样式标记；abandoned 由页面用私有内联样式呈现中性色（不改 globals.css）。 */
export function mockSessionStatusTone(status: string): MockSessionStatusTone {
  if (status === "completed") return "completed";
  if (status === "abandoned") return "abandoned";
  return "progress";
}

export type MockSessionHistoryAction = "continue" | "review" | "none";

/**
 * 历史列表点击后的动作：进行中 → 继续作答，已完成 → 查看复盘；
 * 已终止（以及未知状态）不进入考场或复盘，只保留删除操作。
 */
export function mockSessionHistoryAction(status: string): MockSessionHistoryAction {
  if (status === "completed") return "review";
  if (status === "in_progress") return "continue";
  return "none";
}

/** 新的静态考场路由：/interview/mock/session/?id=<uuid>。 */
export function mockSessionHref(sessionId: string): string {
  return `/interview/mock/session/?id=${encodeURIComponent(sessionId)}`;
}

/** 新的静态复盘路由：/interview/mock/session/review/?id=<uuid>。 */
export function mockReviewHref(sessionId: string): string {
  return `/interview/mock/session/review/?id=${encodeURIComponent(sessionId)}`;
}
