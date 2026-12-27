import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIServiceError } from "../src/lib/ai";
import {
  abandonMockSession,
  createMockSession,
  deleteMockSession,
  isMockAIConfigMissing,
  loadMockSession,
  performMockAction,
} from "../src/lib/mock-client";
import { isMockSessionId } from "../src/lib/mock-flow";

type Row = Record<string, any>;

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  readAIConfig: vi.fn(),
  getMockTurn: vi.fn(),
}));

vi.mock("../src/lib/supabase/client", () => ({
  createClient: mocks.createClient,
}));

vi.mock("../src/lib/client-ai", () => ({
  AI_CLIENT_NOT_CONFIGURED_MESSAGE: "AI 未配置（测试）",
  readAIConfig: mocks.readAIConfig,
}));

vi.mock("../src/lib/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/ai")>();
  return { ...actual, getMockTurn: mocks.getMockTurn };
});

const KEY = "sk-test-mock-client-0123456789";
const USER_ID = "user-1";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const QUESTION_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_QUESTION_ID = "33333333-3333-4333-8333-333333333333";
const NOW = "2026-12-27T00:00:05.000Z";

const AI_CONFIG = { apiKey: KEY, baseUrl: "https://ai.example/v1", model: "mock-model", provider: "custom" };

type Filter = [string, unknown];
type DbOp = { table: string; kind: string; payload?: unknown; filters: Filter[] };

/**
 * 内存版 Supabase 假实现：支持 helper 用到的 select/insert/update/delete、
 * eq 条件、order 排序、maybeSingle 与 thenable，并按条件真实更新行，
 * 用来验证“成功才写库”、条件更新与状态推进（不访问网络）。
 */
function createFakeSupabase(
  initial: {
    mock_sessions?: Row[];
    mock_session_questions?: Row[];
    interview_questions?: Row[];
  },
  options: { failDelete?: unknown; failUpdate?: unknown } = {},
) {
  const tables: Record<string, Row[]> = {
    mock_sessions: (initial.mock_sessions ?? []).map((row) => ({ ...row })),
    mock_session_questions: (initial.mock_session_questions ?? []).map((row) => ({ ...row })),
    interview_questions: (initial.interview_questions ?? []).map((row) => ({ ...row })),
  };
  const ops: DbOp[] = [];
  const getUser = vi.fn(async () => ({ data: { user: { id: USER_ID } }, error: null }));

  function from(table: string) {
    let kind: "select" | "insert" | "update" | "delete" = "select";
    let payload: unknown;
    const filters: Filter[] = [];
    const orders: { column: string; ascending: boolean }[] = [];

    const execute = () => {
      ops.push({ table, kind, payload, filters: filters.map((item) => [...item] as Filter) });
      if (!tables[table]) tables[table] = [];
      const rows = tables[table];
      const matching = () => rows.filter((row) => filters.every(([column, value]) => row[column] === value));

      if (kind === "select") {
        let result = matching();
        for (const order of [...orders].reverse()) {
          result = [...result].sort((a, b) => {
            const av = a[order.column];
            const bv = b[order.column];
            if (av === bv) return 0;
            const cmp = av > bv ? 1 : -1;
            return order.ascending ? cmp : -cmp;
          });
        }
        return { data: result, error: null };
      }
      if (kind === "insert") {
        const incoming = (Array.isArray(payload) ? payload : [payload]) as Row[];
        const inserted = incoming.map((row) => ({ ...row }));
        rows.push(...inserted);
        return { data: inserted, error: null };
      }
      if (kind === "update") {
        if (options.failUpdate) return { data: null, error: options.failUpdate };
        const targets = matching();
        for (const row of targets) Object.assign(row, payload as Row);
        return { data: targets, error: null };
      }
      if (options.failDelete) return { data: null, error: options.failDelete };
      const removed = matching();
      tables[table] = rows.filter((row) => !removed.includes(row));
      // 模拟外键 ON DELETE CASCADE：删除场次时一并清理其题目。
      if (table === "mock_sessions" && tables.mock_session_questions) {
        const removedIds = new Set(removed.map((row) => row.id));
        tables.mock_session_questions = tables.mock_session_questions.filter(
          (row) => !removedIds.has(row.session_id),
        );
      }
      return { data: removed, error: null };
    };

    const cloneData = (data: unknown) =>
      Array.isArray(data) ? data.map((row) => ({ ...(row as Row) })) : data;

    const builder = {
      select(_columns?: string) {
        return builder;
      },
      eq(column: string, value: unknown) {
        filters.push([column, value]);
        return builder;
      },
      order(column: string, options?: { ascending?: boolean }) {
        orders.push({ column, ascending: options?.ascending !== false });
        return builder;
      },
      insert(value: unknown) {
        kind = "insert";
        payload = value;
        return builder;
      },
      update(value: unknown) {
        kind = "update";
        payload = value;
        return builder;
      },
      delete() {
        kind = "delete";
        return builder;
      },
      async maybeSingle() {
        const result = execute();
        if (result.error) return { data: null, error: result.error };
        const data = Array.isArray(result.data) ? (result.data as Row[]) : [];
        return { data: data.length ? { ...data[0] } : null, error: null };
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve()
          .then(() => {
            const result = execute();
            return { data: cloneData(result.data), error: result.error };
          })
          .then(resolve, reject);
      },
    };
    return builder;
  }

  return { supabase: { auth: { getUser }, from }, tables, ops };
}

function setup(
  initial: {
    mock_sessions?: Row[];
    mock_session_questions?: Row[];
    interview_questions?: Row[];
  },
  options: { failDelete?: unknown; failUpdate?: unknown } = {},
) {
  const db = createFakeSupabase(initial, options);
  mocks.createClient.mockReturnValue(db.supabase);
  return db;
}

function sessionRow(overrides: Row = {}): Row {
  return {
    id: SESSION_ID,
    user_id: USER_ID,
    mode: "stress",
    question_count: 3,
    status: "in_progress",
    current_position: 0,
    started_at: "2026-12-27T00:00:00.000Z",
    completed_at: null,
    total_seconds: null,
    created_at: "2026-12-27T00:00:00.000Z",
    ...overrides,
  };
}

function questionRow(overrides: Row = {}): Row {
  return {
    id: QUESTION_ID,
    session_id: SESSION_ID,
    user_id: USER_ID,
    position: 0,
    question_id: "q-1",
    category: "专业题",
    question: "请解释肿瘤免疫治疗中的免疫检查点。",
    reference_answer: "参考答案",
    keywords: ["PD-1", "免疫检查点"],
    difficulty: 2,
    phase: "main_answering",
    phase_started_at: "2026-12-27T00:00:00.000Z",
    thinking_seconds: 12,
    answering_seconds: 30,
    current_round: 0,
    main_answer: null,
    main_feedback: null,
    followups: [],
    closing_feedback: null,
    improvement_points: [],
    started_at: "2026-12-27T00:00:00.000Z",
    completed_at: null,
    ...overrides,
  };
}

function writes(db: ReturnType<typeof createFakeSupabase>) {
  return db.ops.filter((op) => op.kind === "update" || op.kind === "insert" || op.kind === "delete");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  mocks.createClient.mockReset();
  mocks.readAIConfig.mockReset();
  mocks.getMockTurn.mockReset();
  mocks.readAIConfig.mockReturnValue({ ...AI_CONFIG });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("mock-client 创建场次", () => {
  it("按 sort_order、id 读取可见题库，Fisher–Yates 抽题并写入同旧 API 的列", async () => {
    const db = setup({
      interview_questions: [
        { id: "q-b", category: "专业题", question: "B", reference_answer: "", keywords: [], difficulty: 2, sort_order: 1 },
        { id: "q-a", category: "专业题", question: "A", reference_answer: "RA", keywords: ["k"], difficulty: 3, sort_order: 1 },
        { id: "q-c", category: "病例分析题", question: "C", reference_answer: "RC", keywords: ["c"], difficulty: 4, sort_order: 0 },
        { id: "q-d", category: "英语题", question: "D", reference_answer: "", keywords: [], difficulty: 1, sort_order: 2 },
      ],
    });
    // 恒定接近 1：Fisher–Yates 每轮不交换，抽题顺序等于排序后的题库顺序。
    vi.spyOn(Math, "random").mockReturnValue(0.999999);

    const sessionId = await createMockSession({ mode: "gentle", count: 3 });
    expect(isMockSessionId(sessionId)).toBe(true);

    expect(db.tables.mock_sessions).toHaveLength(1);
    expect(db.tables.mock_sessions[0]).toMatchObject({
      id: sessionId,
      user_id: USER_ID,
      mode: "gentle",
      question_count: 3,
      status: "in_progress",
      current_position: 0,
      started_at: NOW,
      created_at: NOW,
    });

    const rows = db.tables.mock_session_questions;
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.position)).toEqual([0, 1, 2]);
    expect(rows.map((row) => row.question_id)).toEqual(["q-c", "q-a", "q-b"]);
    expect(rows.map((row) => row.phase)).toEqual(["main_thinking", "pending", "pending"]);
    expect(rows.map((row) => row.phase_started_at)).toEqual([NOW, null, null]);
    expect(rows.map((row) => row.started_at)).toEqual([NOW, null, null]);
    expect(rows.map((row) => row.reference_answer)).toEqual(["RC", "RA", ""]);
    expect(rows.map((row) => row.keywords)).toEqual([["c"], ["k"], []]);
    expect(rows.map((row) => row.difficulty)).toEqual([4, 3, 2]);
    expect(new Set([sessionId, ...rows.map((row) => row.id)]).size).toBe(4);
    expect(rows.every((row) => row.session_id === sessionId && row.user_id === USER_ID)).toBe(true);
    expect(JSON.stringify(db.tables)).not.toContain(KEY);
  });

  it("模式/题数非法或题库不足时抛明确错误且不写库", async () => {
    const db = setup({
      interview_questions: [
        { id: "q-1", category: "专业题", question: "A", reference_answer: "", keywords: [], difficulty: 2, sort_order: 0 },
        { id: "q-2", category: "专业题", question: "B", reference_answer: "", keywords: [], difficulty: 2, sort_order: 1 },
      ],
    });

    await expect(createMockSession({ mode: "hard", count: 3 })).rejects.toThrow("请选择追问模式。");
    await expect(createMockSession({ mode: "gentle", count: 2 })).rejects.toThrow("题数需为 3–10 题。");
    await expect(createMockSession({ mode: "gentle", count: 3 })).rejects.toThrow("题库可用题目不足 3 道");
    expect(db.tables.mock_sessions).toHaveLength(0);
    expect(db.tables.mock_session_questions).toHaveLength(0);
  });
});

describe("mock-client 读取场次", () => {
  it("读取本人场次与按 position 排序的题目；非法 id 不发查询", async () => {
    const db = setup({
      mock_sessions: [sessionRow()],
      mock_session_questions: [
        questionRow({ id: SECOND_QUESTION_ID, position: 1, phase: "pending" }),
        questionRow({ id: QUESTION_ID, position: 0 }),
      ],
    });

    const loaded = await loadMockSession(SESSION_ID);
    expect(loaded.session.id).toBe(SESSION_ID);
    expect(loaded.questions.map((question) => question.position)).toEqual([0, 1]);
    expect(loaded.questions.map((question) => question.id)).toEqual([QUESTION_ID, SECOND_QUESTION_ID]);

    await expect(loadMockSession("not-a-uuid")).rejects.toThrow("模拟场次链接不正确");
    await expect(loadMockSession("44444444-4444-4444-8444-444444444444")).rejects.toThrow("没有找到这次模拟面试");
    expect(db.tables.mock_sessions).toHaveLength(1);
  });
});

describe("mock-client 主答与追问", () => {
  it("submit_main 成功后写入主答反馈、第 1 轮追问与作答用时，AI 入参同旧 API", async () => {
    const db = setup({ mock_sessions: [sessionRow()], mock_session_questions: [questionRow()] });
    mocks.getMockTurn.mockResolvedValue({
      feedback: "主答反馈",
      next_followup: "请结合 PD-1 说明它的作用机制。",
      closing: null,
      improvement_points: [],
    });

    const result = await performMockAction({
      action: "submit_main",
      sessionQuestionId: QUESTION_ID,
      answer: "  我的主答  ",
    });
    expect(result.action).toBe("submit_main");
    if (result.action !== "submit_main") throw new Error("unexpected action");

    const row = db.tables.mock_session_questions[0];
    expect(row).toMatchObject({
      phase: "followup_thinking",
      phase_started_at: NOW,
      thinking_seconds: 12,
      answering_seconds: 35,
      main_answer: "我的主答",
      main_feedback: "主答反馈",
      current_round: 1,
      followups: [{ round: 1, prompt: "请结合 PD-1 说明它的作用机制。", answer: null, feedback: null }],
      closing_feedback: null,
      improvement_points: [],
    });
    expect(result.question.id).toBe(QUESTION_ID);
    expect(result.question.phase).toBe("followup_thinking");

    expect(mocks.getMockTurn).toHaveBeenCalledTimes(1);
    const [input, config] = mocks.getMockTurn.mock.calls[0] as [Row, Row];
    expect(input).toEqual({
      mode: "stress",
      category: "专业题",
      question: "请解释肿瘤免疫治疗中的免疫检查点。",
      referenceAnswer: "参考答案",
      keywords: ["PD-1", "免疫检查点"],
      round: 0,
      mainAnswer: "我的主答",
      followups: [],
      isFinal: false,
    });
    expect(config).toEqual({ apiKey: KEY, baseUrl: "https://ai.example/v1", model: "mock-model" });
    expect(JSON.stringify(row)).not.toContain(KEY);

    const update = db.ops.find((op) => op.kind === "update");
    expect(update?.filters).toEqual(
      expect.arrayContaining([
        ["id", QUESTION_ID],
        ["phase", "main_answering"],
      ]),
    );
  });

  it("AI 失败时不写库，原阶段、主答与累计用时保持不变", async () => {
    const db = setup({ mock_sessions: [sessionRow()], mock_session_questions: [questionRow()] });
    mocks.getMockTurn.mockRejectedValue(new AIServiceError("AI 服务暂时不可用，请稍后重试。", 502));

    await expect(
      performMockAction({ action: "submit_main", sessionQuestionId: QUESTION_ID, answer: "我的主答" }),
    ).rejects.toThrow("AI 服务暂时不可用");

    const row = db.tables.mock_session_questions[0];
    expect(row.phase).toBe("main_answering");
    expect(row.main_answer).toBeNull();
    expect(row.main_feedback).toBeNull();
    expect(row.answering_seconds).toBe(30);
    expect(row.followups).toEqual([]);
    expect(writes(db)).toHaveLength(0);
  });

  it("浏览器未配置 AI 时抛 503 设置引导错误，不调用模型、不写库", async () => {
    const db = setup({ mock_sessions: [sessionRow()], mock_session_questions: [questionRow()] });
    mocks.readAIConfig.mockReturnValue(null);

    let caught: unknown;
    try {
      await performMockAction({ action: "submit_main", sessionQuestionId: QUESTION_ID, answer: "我的主答" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AIServiceError);
    expect((caught as AIServiceError).status).toBe(503);
    expect((caught as Error).message).toBe("AI 未配置（测试）");
    expect(isMockAIConfigMissing(caught)).toBe(true);
    expect(mocks.getMockTurn).not.toHaveBeenCalled();
    expect(db.tables.mock_session_questions[0].phase).toBe("main_answering");
    expect(writes(db)).toHaveLength(0);
  });

  it("前两轮追问成功后写入本轮反馈并追加下一问", async () => {
    const db = setup({
      mock_sessions: [sessionRow({ mode: "gentle" })],
      mock_session_questions: [
        questionRow({
          phase: "followup_answering",
          phase_started_at: "2026-12-27T00:00:02.000Z",
          thinking_seconds: 20,
          answering_seconds: 40,
          current_round: 1,
          main_answer: "我的主答",
          main_feedback: "主答反馈",
          followups: [{ round: 1, prompt: "第一问", answer: null, feedback: null }],
        }),
      ],
    });
    mocks.getMockTurn.mockResolvedValue({
      feedback: "第一轮反馈",
      next_followup: "第二问",
      closing: null,
      improvement_points: [],
    });

    await performMockAction({ action: "submit_followup", sessionQuestionId: QUESTION_ID, round: 1, answer: "第一轮回答" });

    const row = db.tables.mock_session_questions[0];
    expect(row).toMatchObject({
      phase: "followup_thinking",
      phase_started_at: NOW,
      answering_seconds: 43,
      current_round: 2,
      followups: [
        { round: 1, prompt: "第一问", answer: "第一轮回答", feedback: "第一轮反馈" },
        { round: 2, prompt: "第二问", answer: null, feedback: null },
      ],
      closing_feedback: null,
      completed_at: null,
    });
    const [input] = mocks.getMockTurn.mock.calls[0] as [Row];
    expect(input).toMatchObject({ mode: "gentle", round: 1, isFinal: false, mainAnswer: "我的主答" });
    expect((input.followups as Row[])[0]).toMatchObject({ answer: "第一轮回答", feedback: null });

    const update = db.ops.find((op) => op.kind === "update");
    expect(update?.filters).toEqual(
      expect.arrayContaining([
        ["id", QUESTION_ID],
        ["phase", "followup_answering"],
        ["current_round", 1],
      ]),
    );
  });

  it("第 3 轮追问写入反馈、收束反馈与改进点，并把本题置为 completed", async () => {
    const followups = [
      { round: 1, prompt: "第一问", answer: "回答一", feedback: "反馈一" },
      { round: 2, prompt: "第二问", answer: "回答二", feedback: "反馈二" },
      { round: 3, prompt: "第三问", answer: null, feedback: null },
    ];
    const db = setup({
      mock_sessions: [sessionRow({ mode: "gentle" })],
      mock_session_questions: [
        questionRow({
          phase: "followup_answering",
          phase_started_at: "2026-12-27T00:00:01.000Z",
          thinking_seconds: 20,
          answering_seconds: 40,
          current_round: 3,
          main_answer: "我的主答",
          main_feedback: "主答反馈",
          followups,
        }),
      ],
    });
    mocks.getMockTurn.mockResolvedValue({
      feedback: "第三轮反馈",
      next_followup: null,
      closing: "整题收束",
      improvement_points: ["改进一", "改进二"],
    });

    const result = await performMockAction({
      action: "submit_followup",
      sessionQuestionId: QUESTION_ID,
      round: 3,
      answer: "  第三轮回答  ",
    });
    expect(result.action).toBe("submit_followup");

    const row = db.tables.mock_session_questions[0];
    expect(row).toMatchObject({
      phase: "completed",
      phase_started_at: null,
      answering_seconds: 44,
      current_round: 3,
      closing_feedback: "整题收束",
      improvement_points: ["改进一", "改进二"],
      completed_at: NOW,
      followups: [
        { round: 1, prompt: "第一问", answer: "回答一", feedback: "反馈一" },
        { round: 2, prompt: "第二问", answer: "回答二", feedback: "反馈二" },
        { round: 3, prompt: "第三问", answer: "第三轮回答", feedback: "第三轮反馈" },
      ],
    });
    expect(followups[2].answer).toBeNull();

    const [input] = mocks.getMockTurn.mock.calls[0] as [Row];
    expect(input).toMatchObject({ round: 3, isFinal: true, mode: "gentle", mainAnswer: "我的主答" });
    expect((input.followups as Row[])[2]).toMatchObject({ round: 3, answer: "第三轮回答", feedback: null });
  });

  it("轮次或阶段不匹配时拒绝，不调用 AI", async () => {
    const db = setup({ mock_sessions: [sessionRow()], mock_session_questions: [questionRow()] });

    await expect(
      performMockAction({ action: "submit_followup", sessionQuestionId: QUESTION_ID, round: 1, answer: "回答" }),
    ).rejects.toThrow("当前追问状态已变化，请刷新页面。");
    await expect(
      performMockAction({ action: "submit_followup", sessionQuestionId: QUESTION_ID, round: 4, answer: "回答" }),
    ).rejects.toThrow("追问轮次不正确。");
    await expect(
      performMockAction({ action: "submit_main", sessionQuestionId: QUESTION_ID, answer: "   " }),
    ).rejects.toThrow("请先写下你的回答。");
    await expect(
      performMockAction({ action: "submit_main", sessionQuestionId: QUESTION_ID, answer: "a".repeat(6001) }),
    ).rejects.toThrow("回答过长，请控制在 6000 字符以内。");

    expect(mocks.getMockTurn).not.toHaveBeenCalled();
    expect(writes(db)).toHaveLength(0);
  });

  it("同一题在途时拒绝第二次操作，完成后释放锁", async () => {
    const db = setup({ mock_sessions: [sessionRow()], mock_session_questions: [questionRow()] });
    let releaseTurn!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    mocks.getMockTurn.mockImplementationOnce(async () => {
      markStarted();
      await new Promise<void>((resolve) => {
        releaseTurn = resolve;
      });
      return { feedback: "主答反馈", next_followup: "下一问", closing: null, improvement_points: [] };
    });

    const first = performMockAction({ action: "submit_main", sessionQuestionId: QUESTION_ID, answer: "我的主答" });
    await expect(
      performMockAction({ action: "submit_main", sessionQuestionId: QUESTION_ID, answer: "我的主答" }),
    ).rejects.toThrow("这道题的操作正在处理中，请稍候再试。");

    await started;
    releaseTurn();
    await expect(first).resolves.toMatchObject({ action: "submit_main" });
    expect(mocks.getMockTurn).toHaveBeenCalledTimes(1);
    expect(db.tables.mock_session_questions[0].main_feedback).toBe("主答反馈");

    // 锁已释放：再次提交会按最新阶段给出冲突，而不是“正在处理中”。
    await expect(
      performMockAction({ action: "submit_main", sessionQuestionId: QUESTION_ID, answer: "再答一次" }),
    ).rejects.toThrow("主答已提交或当前状态已变化，请刷新页面。");
  });
});

describe("mock-client 推进场次", () => {
  it("advance 非最后一题：下一题 pending → main_thinking，场次 current_position + 1", async () => {
    const next = questionRow({
      id: SECOND_QUESTION_ID,
      position: 1,
      phase: "pending",
      phase_started_at: null,
      started_at: null,
      thinking_seconds: 0,
      answering_seconds: 0,
    });
    const db = setup({
      mock_sessions: [sessionRow({ current_position: 0, question_count: 3 })],
      mock_session_questions: [questionRow({ phase: "completed", phase_started_at: null }), next],
    });

    const result = await performMockAction({ action: "advance", sessionQuestionId: QUESTION_ID });
    expect(result.action).toBe("advance");
    if (result.action !== "advance") throw new Error("unexpected action");
    expect(result.done).toBe(false);
    expect(result.session.current_position).toBe(1);

    expect(db.tables.mock_sessions[0].current_position).toBe(1);
    expect(db.tables.mock_sessions[0].status).toBe("in_progress");
    const nextRow = db.tables.mock_session_questions.find((row) => row.id === SECOND_QUESTION_ID);
    expect(nextRow).toMatchObject({ phase: "main_thinking", phase_started_at: NOW, started_at: NOW });
    expect(db.tables.mock_session_questions[0].phase).toBe("completed");
  });

  it("advance 最后一题：场次 completed，按 started_at 到此刻累计 total_seconds", async () => {
    const db = setup({
      mock_sessions: [sessionRow({ current_position: 2, question_count: 3 })],
      mock_session_questions: [questionRow({ position: 2, phase: "completed", phase_started_at: null })],
    });

    const result = await performMockAction({ action: "advance", sessionQuestionId: QUESTION_ID });
    expect(result.action).toBe("advance");
    if (result.action !== "advance") throw new Error("unexpected action");
    expect(result.done).toBe(true);
    expect(result.session).toMatchObject({
      status: "completed",
      current_position: 3,
      completed_at: NOW,
      total_seconds: 5,
    });
    expect(db.tables.mock_sessions[0]).toMatchObject({
      status: "completed",
      current_position: 3,
      completed_at: NOW,
      total_seconds: 5,
    });
  });

  it("本题未收束或场次已结束时 advance 给出冲突提示", async () => {
    const db = setup({
      mock_sessions: [sessionRow()],
      mock_session_questions: [questionRow({ phase: "followup_answering" })],
    });
    await expect(
      performMockAction({ action: "advance", sessionQuestionId: QUESTION_ID }),
    ).rejects.toThrow("请先完成本题的三轮追问。");

    db.tables.mock_session_questions[0].phase = "completed";
    db.tables.mock_sessions[0].status = "completed";
    await expect(
      performMockAction({ action: "advance", sessionQuestionId: QUESTION_ID }),
    ).rejects.toThrow("这场模拟面试已经结束，可直接查看复盘。");
  });
});

describe("mock-client 终止模拟", () => {
  it("仅本人进行中的场次可终止：写 abandoned、completed_at 与当前 total_seconds，不标 completed", async () => {
    const db = setup({
      mock_sessions: [sessionRow()],
      mock_session_questions: [questionRow()],
    });

    const updated = await abandonMockSession(SESSION_ID);
    expect(updated).toMatchObject({
      id: SESSION_ID,
      status: "abandoned",
      completed_at: NOW,
      total_seconds: 5,
      current_position: 0,
    });
    expect(updated.status).not.toBe("completed");
    expect(db.tables.mock_sessions[0]).toMatchObject({
      status: "abandoned",
      completed_at: NOW,
      total_seconds: 5,
    });
    // 题目进度原样保留，不伪造完成
    expect(db.tables.mock_session_questions[0]).toMatchObject({ phase: "main_answering" });

    const updates = db.ops.filter((op) => op.kind === "update");
    expect(updates).toHaveLength(1);
    expect(updates[0].table).toBe("mock_sessions");
    expect(updates[0].payload).toEqual({ status: "abandoned", completed_at: NOW, total_seconds: 5 });
    expect(updates[0].filters).toEqual(
      expect.arrayContaining([
        ["id", SESSION_ID],
        ["user_id", USER_ID],
        ["status", "in_progress"],
      ]),
    );
  });

  it("非本人、不存在或非法 id 的场次不能终止，也不发更新", async () => {
    const otherDb = setup({
      mock_sessions: [sessionRow({ user_id: "other-user" })],
    });
    await expect(abandonMockSession(SESSION_ID)).rejects.toMatchObject({
      name: "MockClientError",
      code: "not_found",
    });
    expect(otherDb.tables.mock_sessions[0].status).toBe("in_progress");
    expect(otherDb.ops.filter((op) => op.kind === "update")).toHaveLength(0);

    const missingDb = setup({});
    await expect(abandonMockSession(SESSION_ID)).rejects.toThrow("没有找到这场模拟面试");
    expect(writes(missingDb)).toHaveLength(0);

    mocks.createClient.mockClear();
    await expect(abandonMockSession("not-a-uuid")).rejects.toThrow("模拟场次链接不正确");
    await expect(abandonMockSession("   ")).rejects.toThrow("缺少模拟场次。");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("已完成或已终止的场次拒绝再次终止，原状态与用时不被覆盖", async () => {
    const completedDb = setup({
      mock_sessions: [
        sessionRow({ status: "completed", completed_at: "2026-12-27T00:00:03.000Z", total_seconds: 3 }),
      ],
    });
    await expect(abandonMockSession(SESSION_ID)).rejects.toThrow("这场模拟已经结束，不能再次终止。");
    expect(completedDb.tables.mock_sessions[0]).toMatchObject({
      status: "completed",
      completed_at: "2026-12-27T00:00:03.000Z",
      total_seconds: 3,
    });
    expect(writes(completedDb)).toHaveLength(0);

    const abandonedDb = setup({
      mock_sessions: [
        sessionRow({ status: "abandoned", completed_at: "2026-12-27T00:00:02.000Z", total_seconds: 2 }),
      ],
    });
    await expect(abandonMockSession(SESSION_ID)).rejects.toThrow("这场模拟已经结束，不能再次终止。");
    expect(abandonedDb.tables.mock_sessions[0]).toMatchObject({
      status: "abandoned",
      completed_at: "2026-12-27T00:00:02.000Z",
      total_seconds: 2,
    });
    expect(writes(abandonedDb)).toHaveLength(0);
  });

  it("终止时权限/RLS 拒绝给出可展示的提示，且不改变场次", async () => {
    const db = setup(
      { mock_sessions: [sessionRow()] },
      { failUpdate: { code: "42501", message: "new row violates row-level security policy for table mock_sessions" } },
    );
    await expect(abandonMockSession(SESSION_ID)).rejects.toThrow("没有权限终止这场模拟面试");
    expect(db.tables.mock_sessions[0].status).toBe("in_progress");
  });

  it("已终止的场次不能用 advance 标为 completed", async () => {
    const db = setup({
      mock_sessions: [
        sessionRow({
          status: "abandoned",
          current_position: 2,
          question_count: 3,
          completed_at: NOW,
          total_seconds: 5,
        }),
      ],
      mock_session_questions: [questionRow({ position: 2, phase: "completed", phase_started_at: null })],
    });
    await expect(
      performMockAction({ action: "advance", sessionQuestionId: QUESTION_ID }),
    ).rejects.toThrow("这场模拟面试已终止，无法继续作答。");
    expect(db.tables.mock_sessions[0].status).toBe("abandoned");
    expect(writes(db)).toHaveLength(0);
  });
});

describe("mock-client 删除记录", () => {
  const OTHER_SESSION_ID = "55555555-5555-4555-8555-555555555555";
  const OTHER_QUESTION_ID = "66666666-6666-4666-8666-666666666666";

  it("删除本人场次并通过外键级联清理题目，不触碰他人记录", async () => {
    const db = setup({
      mock_sessions: [
        sessionRow(),
        sessionRow({ id: OTHER_SESSION_ID, user_id: "other-user", started_at: "2026-12-26T00:00:00.000Z" }),
      ],
      mock_session_questions: [
        questionRow(),
        questionRow({ id: OTHER_QUESTION_ID, session_id: OTHER_SESSION_ID, user_id: "other-user" }),
      ],
    });

    await expect(deleteMockSession(SESSION_ID)).resolves.toBeUndefined();

    expect(db.tables.mock_sessions.map((row) => row.id)).toEqual([OTHER_SESSION_ID]);
    expect(db.tables.mock_session_questions.map((row) => row.id)).toEqual([OTHER_QUESTION_ID]);
    const deletes = db.ops.filter((item) => item.kind === "delete");
    expect(deletes).toHaveLength(1);
    expect(deletes[0].table).toBe("mock_sessions");
    expect(deletes[0].filters).toEqual([
      ["id", SESSION_ID],
      ["user_id", USER_ID],
    ]);
    expect(db.ops.filter((item) => item.kind === "update")).toHaveLength(0);
  });

  it("不属于本人或不存在的场次删除失败并给出提示，他人记录不受影响", async () => {
    const db = setup({
      mock_sessions: [sessionRow({ user_id: "other-user" })],
    });
    await expect(deleteMockSession(SESSION_ID)).rejects.toMatchObject({
      name: "MockClientError",
      code: "not_found",
    });
    await expect(deleteMockSession(SESSION_ID)).rejects.toThrow("没有找到这条模拟面试记录");
    expect(db.tables.mock_sessions).toHaveLength(1);
    expect(db.tables.mock_sessions[0].user_id).toBe("other-user");
    expect(db.ops.filter((op) => op.kind === "delete")).toHaveLength(2);
    expect(db.ops.filter((op) => op.kind === "update")).toHaveLength(0);
  });

  it("已删除/缺失的记录再次删除会提示，不残留题目", async () => {
    const db = setup({
      mock_sessions: [sessionRow()],
      mock_session_questions: [questionRow()],
    });
    await deleteMockSession(SESSION_ID);
    await expect(deleteMockSession(SESSION_ID)).rejects.toThrow("没有找到这条模拟面试记录");
    expect(db.tables.mock_sessions).toHaveLength(0);
    expect(db.tables.mock_session_questions).toHaveLength(0);
  });

  it("RLS/权限错误会转成中文提示，记录保留", async () => {
    const db = setup(
      { mock_sessions: [sessionRow()] },
      { failDelete: { code: "42501", message: "permission denied for table mock_sessions" } },
    );
    await expect(deleteMockSession(SESSION_ID)).rejects.toThrow("没有权限删除这条模拟面试记录");
    expect(db.tables.mock_sessions).toHaveLength(1);
  });

  it("非法 id 不发请求、不删库", async () => {
    mocks.createClient.mockClear();
    await expect(deleteMockSession("not-a-uuid")).rejects.toThrow("模拟场次链接不正确");
    await expect(deleteMockSession("")).rejects.toThrow("缺少模拟场次。");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});
