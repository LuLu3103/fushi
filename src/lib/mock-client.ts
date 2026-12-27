"use client";

/**
 * 纯静态模拟面试的浏览器数据层。
 *
 * 旧实现由 Next API 路由在服务端用登录用户身份读写 Supabase，
 * 再由服务端调用 AI。静态导出没有 API 路由，这里把同样的逻辑搬到浏览器：
 * - 所有数据库读写走浏览器 supabase client，受现有 RLS（仅本人）约束；
 * - AI 配置只从 localStorage 读取（readAIConfig），API Key 不落库、不打印；
 * - 计时使用当前浏览器的 Date.now()，没有服务器时间；
 * - 状态推进仍使用带 phase/current_position 条件的 update，重复请求不会重复写入。
 */
import { AIServiceError, getMockTurn } from "./ai";
import { AI_CLIENT_NOT_CONFIGURED_MESSAGE, readAIConfig } from "./client-ai";
import {
  MAX_MOCK_QUESTIONS,
  MIN_MOCK_QUESTIONS,
  MOCK_TOTAL_QUESTION_LIMIT,
  type MockMode,
} from "./constants";
import {
  MAX_MOCK_ANSWER_LENGTH,
  answeringPhaseAfterBegin,
  appendNextFollowup,
  elapsedSeconds,
  firstFollowups,
  isFinalFollowupRound,
  isLastMockQuestion,
  isMockSessionId,
  parseMockMode,
  parseMockQuestionCount,
  pickRandomQuestions,
  withFollowupAnswer,
  withFollowupFeedback,
} from "./mock-flow";
import { createClient } from "./supabase/client";
import type {
  FollowupItem,
  InterviewQuestion,
  MockSession,
  MockSessionQuestion,
} from "./types";

type BrowserSupabase = ReturnType<typeof createClient>;

type BankQuestion = Pick<
  InterviewQuestion,
  "id" | "category" | "question" | "reference_answer" | "keywords" | "difficulty" | "sort_order"
>;

export const MOCK_ACTION_FALLBACK_ERROR =
  "本轮操作没有完成，请稍后重试；如果连续失败，请刷新页面查看已保存的进度。";
export const MOCK_CREATE_FALLBACK_ERROR = "创建模拟面试失败，请稍后重试。";
export const MOCK_LOAD_FALLBACK_ERROR = "读取模拟面试失败，请稍后重试。";
export const MOCK_ABANDON_FALLBACK_ERROR = "终止模拟面试失败，请稍后重试。";
export const MOCK_DELETE_FALLBACK_ERROR = "删除模拟面试记录失败，请稍后重试。";

export type MockClientErrorCode =
  | "validation"
  | "conflict"
  | "not_found"
  | "unauthenticated"
  | "unknown";

/** 可直接展示给用户的中文错误；与 AI 服务错误（AIServiceError）区分。 */
export class MockClientError extends Error {
  code: MockClientErrorCode;

  constructor(message: string, code: MockClientErrorCode = "unknown") {
    super(message);
    this.name = "MockClientError";
    this.code = code;
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "unknown error";
}

/** 识别 PostgREST/PostgreSQL 的权限拒绝（RLS、表权限等），用于给出可操作的提示。 */
function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (code === "42501") return true;
  return typeof message === "string" && /row-level security|permission denied/i.test(message);
}

/**
 * 已知业务错误与 AI 错误原样抛出；其他错误只记录消息（不含 Key），
 * 并转换成与旧 API 一致的兜底提示。
 */
function rethrowActionError(error: unknown, label: string, fallbackMessage: string): never {
  if (error instanceof AIServiceError || error instanceof MockClientError) throw error;
  console.error(`[mock-client] ${label}: ${describeError(error)}`);
  throw new MockClientError(fallbackMessage, "unknown");
}

async function runAction<T>(
  label: string,
  work: () => Promise<T>,
  fallbackMessage: string = MOCK_ACTION_FALLBACK_ERROR,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    return rethrowActionError(error, label, fallbackMessage);
  }
}

/** 浏览器端生成 UUID（与旧 API 的 randomUUID 相同格式）；非安全上下文用 getRandomValues 回退。 */
function createUuid(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error("当前浏览器不支持安全随机数生成，无法创建模拟面试。");
}

async function requireUser(supabase: BrowserSupabase): Promise<{ id: string }> {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) throw new MockClientError("请先登录。", "unauthenticated");
  return data.user;
}

/** 场次 id 校验：缺少/非法时不发任何数据库请求。 */
function normalizeMockSessionId(sessionId: string): string {
  const id = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!id) throw new MockClientError("缺少模拟场次。", "validation");
  if (!isMockSessionId(id)) {
    throw new MockClientError("模拟场次链接不正确，请从模拟首页重新进入。", "validation");
  }
  return id;
}

export type LoadedMockSession = {
  session: MockSession;
  questions: MockSessionQuestion[];
};

/**
 * 读取本人场次与题目（RLS 仅本人可见）。是否跳转复盘、是否已放弃由页面判断。
 */
export async function loadMockSession(sessionId: string): Promise<LoadedMockSession> {
  return runAction(
    "load_session",
    async () => {
      const id = normalizeMockSessionId(sessionId);
      const supabase = createClient();
      const user = await requireUser(supabase);
      const [sessionRes, questionsRes] = await Promise.all([
        supabase.from("mock_sessions").select("*").eq("id", id).eq("user_id", user.id).maybeSingle(),
        supabase
          .from("mock_session_questions")
          .select("*")
          .eq("session_id", id)
          .eq("user_id", user.id)
          .order("position", { ascending: true }),
      ]);
      if (sessionRes.error) throw sessionRes.error;
      if (questionsRes.error) throw questionsRes.error;
      if (!sessionRes.data) {
        throw new MockClientError("没有找到这次模拟面试，可能链接有误或不属于当前账号。", "not_found");
      }
      return {
        session: sessionRes.data as MockSession,
        questions: (questionsRes.data || []) as MockSessionQuestion[],
      };
    },
    MOCK_LOAD_FALLBACK_ERROR,
  );
}

/**
 * 终止进行中的模拟面试（本人）：把场次标为 abandoned（绝不标 completed），
 * 并按字段语义记录终止时刻与从开始到终止的总用时。
 * 只有 in_progress 能终止；重复或过期操作给出明确的冲突提示。
 */
export async function abandonMockSession(sessionId: string): Promise<MockSession> {
  return runAction(
    "abandon_session",
    async () => {
      const id = normalizeMockSessionId(sessionId);
      const supabase = createClient();
      const user = await requireUser(supabase);
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();

      const { data: currentSession, error: readError } = await supabase
        .from("mock_sessions")
        .select("id,status,started_at")
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (readError) throw readError;
      if (!currentSession) {
        throw new MockClientError("没有找到这场模拟面试，可能已被删除或不属于当前账号。", "not_found");
      }
      if (currentSession.status !== "in_progress") {
        throw new MockClientError("这场模拟已经结束，不能再次终止。", "conflict");
      }

      const totalSeconds = elapsedSeconds(currentSession.started_at, nowMs);
      const { data: updated, error: updateError } = await supabase
        .from("mock_sessions")
        .update({ status: "abandoned", completed_at: now, total_seconds: totalSeconds })
        .eq("id", id)
        .eq("user_id", user.id)
        .eq("status", "in_progress")
        .select("*")
        .maybeSingle();
      if (updateError) {
        if (isPermissionDeniedError(updateError)) {
          throw new MockClientError("没有权限终止这场模拟面试，请确认已登录本人账号后重试。", "unknown");
        }
        throw updateError;
      }
      if (!updated) throw new MockClientError("当前状态已发生变化，请刷新页面后重试。", "conflict");
      return updated as MockSession;
    },
    MOCK_ABANDON_FALLBACK_ERROR,
  );
}

/**
 * 删除本人的一场模拟面试记录：只删 mock_sessions 行，
 * mock_session_questions 依赖外键 ON DELETE CASCADE 一并删除。
 * 使用浏览器 Supabase client + RLS（不调用 service role）；返回被删行以识别 RLS 拒绝或记录缺失。
 */
export async function deleteMockSession(sessionId: string): Promise<void> {
  return runAction(
    "delete_session",
    async () => {
      const id = normalizeMockSessionId(sessionId);
      const supabase = createClient();
      const user = await requireUser(supabase);
      const { data, error } = await supabase
        .from("mock_sessions")
        .delete()
        .eq("id", id)
        .eq("user_id", user.id)
        .select("id");
      if (error) {
        if (isPermissionDeniedError(error)) {
          throw new MockClientError("没有权限删除这条模拟面试记录，请确认已登录本人账号后重试。", "unknown");
        }
        throw error;
      }
      if (!data || data.length === 0) {
        throw new MockClientError("没有找到这条模拟面试记录，可能已被删除或不属于当前账号。", "not_found");
      }
    },
    MOCK_DELETE_FALLBACK_ERROR,
  );
}

/**
 * 创建一场模拟面试（对应旧模拟面试创建 API 的 POST）：
 * 校验模式/题数 → 读取当前用户可见题库 → Fisher–Yates 随机抽题 →
 * 插入 mock_sessions 与 mock_session_questions（列、默认值与初始 phase 同旧 API）。
 * 题目批量插入失败时尽力删除刚创建的场次；返回新场次 id。
 */
export async function createMockSession(input: { mode: unknown; count: unknown }): Promise<string> {
  return runAction(
    "create_session",
    async () => {
      const mode = parseMockMode(input.mode);
      if (!mode) throw new MockClientError("请选择追问模式。", "validation");
      const count = parseMockQuestionCount(input.count);
      if (count === null) {
        throw new MockClientError(`题数需为 ${MIN_MOCK_QUESTIONS}–${MAX_MOCK_QUESTIONS} 题。`, "validation");
      }

      const supabase = createClient();
      const user = await requireUser(supabase);

      const { data: bank, error: bankError } = await supabase
        .from("interview_questions")
        .select("id,category,question,reference_answer,keywords,difficulty,sort_order")
        .order("sort_order", { ascending: true })
        .order("id", { ascending: true });
      if (bankError) throw bankError;
      const bankRows = (bank || []) as BankQuestion[];
      if (bankRows.length < count) {
        throw new MockClientError(`题库可用题目不足 ${count} 道，请先导入题库或减少题数。`, "validation");
      }

      const picked = pickRandomQuestions(bankRows, count);
      const now = new Date().toISOString();
      const sessionId = createUuid();

      const { error: sessionError } = await supabase.from("mock_sessions").insert({
        id: sessionId,
        user_id: user.id,
        mode,
        question_count: count,
        status: "in_progress",
        current_position: 0,
        started_at: now,
        created_at: now,
      });
      if (sessionError) throw sessionError;

      const rows = picked.map((question, index) => ({
        id: createUuid(),
        session_id: sessionId,
        user_id: user.id,
        position: index,
        question_id: question.id,
        category: question.category,
        question: question.question,
        reference_answer: question.reference_answer || "",
        keywords: question.keywords || [],
        difficulty: question.difficulty || 2,
        phase: index === 0 ? "main_thinking" : "pending",
        phase_started_at: index === 0 ? now : null,
        started_at: index === 0 ? now : null,
      }));
      const { error: questionsError } = await supabase.from("mock_session_questions").insert(rows);
      if (questionsError) {
        // 题目写入失败时回滚场次（同旧 API）；删除失败不覆盖原始错误。
        await supabase.from("mock_sessions").delete().eq("id", sessionId).eq("user_id", user.id);
        throw questionsError;
      }

      return sessionId;
    },
    MOCK_CREATE_FALLBACK_ERROR,
  );
}

async function loadOwnQuestion(
  supabase: BrowserSupabase,
  sessionQuestionId: string,
  userId: string,
): Promise<MockSessionQuestion> {
  const id = typeof sessionQuestionId === "string" ? sessionQuestionId.trim() : "";
  if (!id) throw new MockClientError("缺少题目。", "validation");
  const { data, error } = await supabase
    .from("mock_session_questions")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new MockClientError("没有找到本次模拟的题目。", "not_found");
  return data as MockSessionQuestion;
}

async function modeOfSession(supabase: BrowserSupabase, sessionId: string, userId: string): Promise<MockMode> {
  const { data, error } = await supabase
    .from("mock_sessions")
    .select("mode")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new MockClientError("模拟面试不存在。", "not_found");
  return data.mode === "stress" ? "stress" : "gentle";
}

function readRequiredAIConfig() {
  const config = readAIConfig();
  if (!config) throw new AIServiceError(AI_CLIENT_NOT_CONFIGURED_MESSAGE, 503);
  return { apiKey: config.apiKey, baseUrl: config.baseUrl, model: config.model };
}

/** 对应旧 action=begin_answer：思考 → 作答，并累计思考秒数。 */
async function beginMockAnswer(sessionQuestionId: string): Promise<MockSessionQuestion> {
  return runAction("begin_answer", async () => {
    const supabase = createClient();
    const user = await requireUser(supabase);
    const sq = await loadOwnQuestion(supabase, sessionQuestionId, user.id);

    const nextPhase = answeringPhaseAfterBegin(sq.phase);
    if (!nextPhase) throw new MockClientError("当前不在思考阶段，请刷新页面。", "conflict");
    const now = new Date().toISOString();
    const elapsed = elapsedSeconds(sq.phase_started_at, Date.parse(now));

    const { data: updated, error } = await supabase
      .from("mock_session_questions")
      .update({
        phase: nextPhase,
        phase_started_at: now,
        thinking_seconds: (sq.thinking_seconds || 0) + elapsed,
      })
      .eq("id", sq.id)
      .eq("user_id", user.id)
      .eq("phase", sq.phase)
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!updated) throw new MockClientError("状态刚刚发生变化，请刷新页面后再试。", "conflict");
    return updated as MockSessionQuestion;
  });
}

/** 对应旧 action=submit_main：调用 AI 生成主答反馈与第 1 轮追问，成功后才写库。 */
async function submitMockMain(sessionQuestionId: string, rawAnswer: string): Promise<MockSessionQuestion> {
  return runAction("submit_main", async () => {
    const supabase = createClient();
    const user = await requireUser(supabase);
    const sq = await loadOwnQuestion(supabase, sessionQuestionId, user.id);

    const answer = typeof rawAnswer === "string" ? rawAnswer.trim() : "";
    if (answer.length < 1) throw new MockClientError("请先写下你的回答。", "validation");
    if (answer.length > MAX_MOCK_ANSWER_LENGTH) {
      throw new MockClientError("回答过长，请控制在 6000 字符以内。", "validation");
    }
    if (sq.phase !== "main_answering") {
      throw new MockClientError("主答已提交或当前状态已变化，请刷新页面。", "conflict");
    }

    const ai = readRequiredAIConfig();
    // 作答用时取“点击提交”这一刻，不把随后等待 AI 的时长算进作答。
    const elapsed = elapsedSeconds(sq.phase_started_at, Date.now());
    const mode = await modeOfSession(supabase, sq.session_id, user.id);
    const turn = await getMockTurn(
      {
        mode,
        category: sq.category,
        question: sq.question,
        referenceAnswer: sq.reference_answer,
        keywords: sq.keywords || [],
        round: 0,
        mainAnswer: answer,
        followups: [],
        isFinal: false,
      },
      ai,
    );
    if (!turn.next_followup) throw new AIServiceError("AI 没有生成追问，请重试。");

    const now = new Date().toISOString();
    const { data: updated, error } = await supabase
      .from("mock_session_questions")
      .update({
        phase: "followup_thinking",
        phase_started_at: now,
        answering_seconds: (sq.answering_seconds || 0) + elapsed,
        main_answer: answer,
        main_feedback: turn.feedback,
        current_round: 1,
        followups: firstFollowups(turn.next_followup),
      })
      .eq("id", sq.id)
      .eq("user_id", user.id)
      .eq("phase", "main_answering")
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!updated) {
      throw new MockClientError("状态刚刚发生变化，请刷新页面查看最新进度。", "conflict");
    }
    return updated as MockSessionQuestion;
  });
}

/**
 * 对应旧 action=submit_followup：校验轮次 → 记录本轮回答 → 调用 AI →
 * 非最后一轮追加下一问；第 3 轮写入收束反馈/改进点并完成本题。成功后才写库。
 */
async function submitMockFollowup(
  sessionQuestionId: string,
  rawRound: unknown,
  rawAnswer: string,
): Promise<MockSessionQuestion> {
  return runAction("submit_followup", async () => {
    const supabase = createClient();
    const user = await requireUser(supabase);
    const sq = await loadOwnQuestion(supabase, sessionQuestionId, user.id);

    const round = Number(rawRound);
    if (!Number.isInteger(round) || round < 1 || round > MOCK_TOTAL_QUESTION_LIMIT) {
      throw new MockClientError("追问轮次不正确。", "validation");
    }
    const answer = typeof rawAnswer === "string" ? rawAnswer.trim() : "";
    if (answer.length < 1) throw new MockClientError("请先写下你的回答。", "validation");
    if (answer.length > MAX_MOCK_ANSWER_LENGTH) {
      throw new MockClientError("回答过长，请控制在 6000 字符以内。", "validation");
    }
    if (sq.phase !== "followup_answering" || sq.current_round !== round) {
      throw new MockClientError("当前追问状态已变化，请刷新页面。", "conflict");
    }
    if (!sq.main_answer) throw new MockClientError("尚未保存主答，请刷新页面。", "conflict");

    const ai = readRequiredAIConfig();
    const existing: FollowupItem[] = Array.isArray(sq.followups) ? (sq.followups as FollowupItem[]) : [];
    const current = existing.find((item) => item.round === round);
    if (!current?.prompt) throw new MockClientError("找不到本轮追问，请刷新页面。", "conflict");

    const answered = withFollowupAnswer(existing, round, answer);
    // 与旧 API 一致：作答用时在请求提交时截取，不含 AI 生成时间。
    const elapsed = elapsedSeconds(sq.phase_started_at, Date.now());
    const isFinal = isFinalFollowupRound(round);
    const mode = await modeOfSession(supabase, sq.session_id, user.id);
    const turn = await getMockTurn(
      {
        mode,
        category: sq.category,
        question: sq.question,
        referenceAnswer: sq.reference_answer,
        keywords: sq.keywords || [],
        round,
        mainAnswer: sq.main_answer,
        followups: answered,
        isFinal,
      },
      ai,
    );
    const withFeedback = withFollowupFeedback(answered, round, turn.feedback);
    const now = new Date().toISOString();

    let update: Record<string, unknown>;
    if (isFinal) {
      update = {
        phase: "completed",
        phase_started_at: null,
        answering_seconds: (sq.answering_seconds || 0) + elapsed,
        followups: withFeedback,
        closing_feedback: turn.closing,
        improvement_points: turn.improvement_points,
        completed_at: now,
      };
    } else {
      if (!turn.next_followup) throw new AIServiceError("AI 没有生成下一轮追问，请重试。");
      update = {
        phase: "followup_thinking",
        phase_started_at: now,
        answering_seconds: (sq.answering_seconds || 0) + elapsed,
        current_round: round + 1,
        followups: appendNextFollowup(withFeedback, round, turn.next_followup),
      };
    }

    const { data: updated, error } = await supabase
      .from("mock_session_questions")
      .update(update)
      .eq("id", sq.id)
      .eq("user_id", user.id)
      .eq("phase", "followup_answering")
      .eq("current_round", round)
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!updated) {
      throw new MockClientError("状态刚刚发生变化，请刷新页面查看最新进度。", "conflict");
    }
    return updated as MockSessionQuestion;
  });
}

export type AdvanceMockResult = { done: boolean; session: MockSession };

/**
 * 对应旧 action=advance：本题 completed 后推进到下一题；
 * 最后一题则场次 completed，并按 started_at 到此刻累计 total_seconds。
 * 仍用 status/current_position 条件更新，重复点击不会越过下一题。
 */
async function advanceMock(sessionQuestionId: string): Promise<AdvanceMockResult> {
  return runAction("advance", async () => {
    const supabase = createClient();
    const user = await requireUser(supabase);
    const sq = await loadOwnQuestion(supabase, sessionQuestionId, user.id);
    if (sq.phase !== "completed") {
      throw new MockClientError("请先完成本题的三轮追问。", "conflict");
    }

    const { data: rawSession, error: sessionError } = await supabase
      .from("mock_sessions")
      .select("*")
      .eq("id", sq.session_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (sessionError) throw sessionError;
    if (!rawSession) throw new MockClientError("没有找到这次模拟面试。", "not_found");
    const session = rawSession as MockSession;
    if (session.status === "abandoned") {
      throw new MockClientError("这场模拟面试已终止，无法继续作答。", "conflict");
    }
    if (session.status !== "in_progress") {
      throw new MockClientError("这场模拟面试已经结束，可直接查看复盘。", "conflict");
    }
    if (session.current_position !== sq.position) {
      throw new MockClientError("进度已变化，请刷新页面。", "conflict");
    }

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const nextPosition = sq.position + 1;

    if (isLastMockQuestion(sq.position, session.question_count)) {
      const total = elapsedSeconds(session.started_at, nowMs);
      const { data: updatedSession, error } = await supabase
        .from("mock_sessions")
        .update({
          status: "completed",
          completed_at: now,
          total_seconds: total,
          current_position: session.question_count,
        })
        .eq("id", session.id)
        .eq("user_id", user.id)
        .eq("status", "in_progress")
        .eq("current_position", sq.position)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      if (!updatedSession) throw new MockClientError("状态刚刚发生变化，请刷新页面。", "conflict");
      return { done: true, session: updatedSession as MockSession };
    }

    const { data: nextRaw, error: nextError } = await supabase
      .from("mock_session_questions")
      .select("id,phase")
      .eq("session_id", session.id)
      .eq("position", nextPosition)
      .maybeSingle();
    if (nextError) throw nextError;
    if (!nextRaw) throw new MockClientError("找不到下一题，可能数据不完整。", "not_found");

    const { error: startError } = await supabase
      .from("mock_session_questions")
      .update({ phase: "main_thinking", phase_started_at: now, started_at: now })
      .eq("id", nextRaw.id)
      .eq("phase", "pending");
    if (startError) throw startError;

    const { data: updatedSession, error: sessionUpdateError } = await supabase
      .from("mock_sessions")
      .update({ current_position: nextPosition })
      .eq("id", session.id)
      .eq("user_id", user.id)
      .eq("status", "in_progress")
      .eq("current_position", sq.position)
      .select("*")
      .maybeSingle();
    if (sessionUpdateError) throw sessionUpdateError;
    if (!updatedSession) throw new MockClientError("状态刚刚发生变化，请刷新页面。", "conflict");
    return { done: false, session: updatedSession as MockSession };
  });
}

export type MockActionInput =
  | { action: "begin_answer"; sessionQuestionId: string }
  | { action: "submit_main"; sessionQuestionId: string; answer: string }
  | { action: "submit_followup"; sessionQuestionId: string; round: number; answer: string }
  | { action: "advance"; sessionQuestionId: string };

export type MockActionResult =
  | { action: "begin_answer"; question: MockSessionQuestion }
  | { action: "submit_main"; question: MockSessionQuestion }
  | { action: "submit_followup"; question: MockSessionQuestion }
  | { action: "advance"; done: boolean; session: MockSession };

/** 同一浏览器标签页内的在途保护：同一题的操作未返回前，不再发起第二个请求。 */
const inFlightQuestionIds = new Set<string>();

/**
 * 旧模拟面试答题 API 的浏览器入口（action 分支与返回结构保持一致）。
 * 跨标签页并发由 update 的 phase/current_round/current_position 条件与 RLS 兜底；
 * 这里的 Set 只用于避免同一标签页里连点造成的重复 AI 调用。
 */
export async function performMockAction(input: MockActionInput): Promise<MockActionResult> {
  const questionId = typeof input.sessionQuestionId === "string" ? input.sessionQuestionId.trim() : "";
  if (!questionId) throw new MockClientError("缺少题目。", "validation");
  if (inFlightQuestionIds.has(questionId)) {
    throw new MockClientError("这道题的操作正在处理中，请稍候再试。", "conflict");
  }
  inFlightQuestionIds.add(questionId);
  try {
    switch (input.action) {
      case "begin_answer":
        return { action: "begin_answer", question: await beginMockAnswer(questionId) };
      case "submit_main":
        return { action: "submit_main", question: await submitMockMain(questionId, input.answer) };
      case "submit_followup":
        return {
          action: "submit_followup",
          question: await submitMockFollowup(questionId, input.round, input.answer),
        };
      case "advance": {
        const result = await advanceMock(questionId);
        return { action: "advance", done: result.done, session: result.session };
      }
      default:
        throw new MockClientError("无法识别的操作。", "validation");
    }
  } finally {
    inFlightQuestionIds.delete(questionId);
  }
}

/** 是否是“当前浏览器未配置 AI”导致的错误（页面据此展示去设置页的引导）。 */
export function isMockAIConfigMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === "AIServiceError" &&
    (error as { status?: unknown }).status === 503
  );
}
