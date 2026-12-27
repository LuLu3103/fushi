import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AI_CLIENT_NOT_CONFIGURED_MESSAGE,
  AI_CONFIG_STORAGE_KEY,
  clearAIConfig,
  fetchAvailableModels,
  getAIConfigStatus,
  readAIConfig,
  requestSpeakingFeedback,
  saveAIConfig,
} from "../src/lib/client-ai";
import { DEFAULT_AI_BASE_URL, DEFAULT_AI_MODEL } from "../src/lib/ai-config";

const KEY = "sk-unit-test-client-ai-0123456789";
const QUESTION_ID = "q-1";
const ANSWER = "This unit-test answer is long enough to be sent to the AI provider for feedback.";

const supabaseMocks = vi.hoisted(() => ({ createClient: vi.fn() }));

vi.mock("../src/lib/supabase/client", () => ({
  createClient: supabaseMocks.createClient,
}));

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear() {
      values.clear();
    },
    getItem(key: string) {
      return values.has(key) ? values.get(key) ?? null : null;
    },
    key(index: number) {
      return Array.from(values.keys())[index] ?? null;
    },
    removeItem(key: string) {
      values.delete(key);
    },
    setItem(key: string, value: string) {
      values.set(key, String(value));
    },
  };
}

function installWindow(storage: Storage = memoryStorage()): Storage {
  vi.stubGlobal("window", { localStorage: storage });
  return storage;
}

function feedbackPayload() {
  return {
    content_score: 4,
    coherence_score: 5,
    content_comment: "内容回应了题目，细节可以更具体。",
    coherence_comment: "结构清楚，衔接自然。",
    highlight: "开头直接回应了题目。",
    suggestions: ["补充一个具体例子。", "用连接词标出层次。"],
  };
}

function aiSuccessResponse(payload: unknown): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

type Row = Record<string, unknown>;

function createFakeSupabase(options: {
  question?: Row | null;
  questionError?: { message: string } | null;
  insertError?: { message: string } | null;
} = {}) {
  const inserted: Row[] = [];
  const getUser = vi.fn(async () => ({ data: { user: { id: "user-1" } }, error: null }));
  const from = vi.fn((table: string) => {
    if (table === "speaking_questions") {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({
              data: options.question ?? null,
              error: options.questionError ?? null,
            })),
          })),
        })),
      };
    }
    if (table === "speaking_attempts") {
      return {
        insert: vi.fn((payload: Row) => {
          inserted.push(payload);
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: options.insertError
                  ? null
                  : { id: "attempt-1", created_at: "2026-01-01T00:00:00.000Z", ...payload },
                error: options.insertError ?? null,
              })),
            })),
          };
        }),
      };
    }
    throw new Error(`unexpected table: ${table}`);
  });

  return { supabase: { auth: { getUser }, from }, inserted };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  supabaseMocks.createClient.mockReset();
});

describe("client-ai 的 localStorage 配置", () => {
  it("SSR / 未保存时安全返回未配置状态，清除为无操作", () => {
    expect(readAIConfig()).toBeNull();
    expect(getAIConfigStatus()).toEqual({
      configured: false,
      source: "none",
      baseUrl: DEFAULT_AI_BASE_URL,
      model: DEFAULT_AI_MODEL,
      hasKey: false,
      provider: "deepseek",
    });
    expect(() => clearAIConfig()).not.toThrow();
  });

  it("校验并规范化后保存到 fushi_ai_config_v1，状态不包含 Key", () => {
    const storage = installWindow();
    const saved = saveAIConfig({
      apiKey: KEY,
      baseUrl: " https://provider.example/v1/ ",
      model: "  my-model  ",
    });

    expect(saved).toEqual({
      apiKey: KEY,
      baseUrl: "https://provider.example/v1",
      model: "my-model",
      provider: "custom",
    });
    expect(AI_CONFIG_STORAGE_KEY).toBe("fushi_ai_config_v1");

    const raw = storage.getItem(AI_CONFIG_STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw as string)).toEqual(saved);
    expect(readAIConfig()).toEqual(saved);

    const status = getAIConfigStatus();
    expect(status).toEqual({
      configured: true,
      source: "localStorage",
      baseUrl: "https://provider.example/v1",
      model: "my-model",
      hasKey: true,
      provider: "custom",
    });
    expect(JSON.stringify(status)).not.toContain(KEY);
  });

  it("预设可被识别；Key 留空时保留旧 Key，只更新 Base URL 与模型", () => {
    installWindow();
    saveAIConfig({ apiKey: KEY, baseUrl: "https://api.deepseek.com", model: "deepseek-chat" });
    expect(getAIConfigStatus().provider).toBe("deepseek");

    const updated = saveAIConfig({ baseUrl: "https://api.openai.com/v1/", model: "gpt-4o-mini" });
    expect(updated).toMatchObject({
      apiKey: KEY,
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      provider: "openai",
    });
  });

  it("首次保存未填 Key 或字段非法时抛错且不写入，错误信息不含 Key", () => {
    const storage = installWindow();
    expect(() =>
      saveAIConfig({ apiKey: "", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" }),
    ).toThrow(/请填写 API Key/);
    expect(storage.getItem(AI_CONFIG_STORAGE_KEY)).toBeNull();

    const attempts: { input: Parameters<typeof saveAIConfig>[0]; pattern: RegExp }[] = [
      { input: { apiKey: KEY, baseUrl: "not-a-url", model: "m" }, pattern: /Base URL/ },
      { input: { apiKey: KEY, baseUrl: "https://api.deepseek.com", model: "bad\nmodel" }, pattern: /模型/ },
      { input: { apiKey: "short", baseUrl: "https://api.deepseek.com", model: "m" }, pattern: /API Key/ },
    ];
    for (const { input, pattern } of attempts) {
      let message = "";
      try {
        saveAIConfig(input);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toMatch(pattern);
      expect(message).not.toContain(KEY);
    }
    expect(storage.getItem(AI_CONFIG_STORAGE_KEY)).toBeNull();
  });

  it("JSON 损坏或字段非法时按未配置处理", () => {
    const storage = installWindow();
    storage.setItem(AI_CONFIG_STORAGE_KEY, "{not-json");
    expect(readAIConfig()).toBeNull();
    expect(getAIConfigStatus()).toMatchObject({ configured: false, hasKey: false });

    const invalidValues: unknown[] = [
      { apiKey: "short", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" },
      { apiKey: KEY, baseUrl: "ftp://provider.example", model: "deepseek-chat" },
      { apiKey: KEY, baseUrl: "https://api.deepseek.com", model: "" },
      { apiKey: KEY, baseUrl: "https://api.deepseek.com" },
      [KEY],
      null,
    ];
    for (const value of invalidValues) {
      storage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(value));
      expect(readAIConfig()).toBeNull();
    }
    expect(getAIConfigStatus()).toMatchObject({
      configured: false,
      baseUrl: DEFAULT_AI_BASE_URL,
      model: DEFAULT_AI_MODEL,
      hasKey: false,
    });
  });

  it("清除后回到未配置状态", () => {
    installWindow();
    saveAIConfig({ apiKey: KEY, baseUrl: "https://api.deepseek.com", model: "deepseek-chat" });
    clearAIConfig();
    expect(readAIConfig()).toBeNull();
    expect(getAIConfigStatus()).toMatchObject({ configured: false, hasKey: false });
  });

  it("localStorage 不可用时读取按未配置处理，保存/清除给出不含 Key 的错误", () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("storage denied");
      },
    });
    expect(readAIConfig()).toBeNull();
    expect(getAIConfigStatus().configured).toBe(false);

    let message = "";
    try {
      saveAIConfig({ apiKey: KEY, baseUrl: "https://api.deepseek.com", model: "deepseek-chat" });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("localStorage");
    expect(message).not.toContain(KEY);
    expect(() => clearAIConfig()).toThrow(/localStorage/);
  });

  it("setItem 失败（如空间不足）时抛错且不泄露 Key", () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    installWindow(storage);

    let message = "";
    try {
      saveAIConfig({ apiKey: KEY, baseUrl: "https://api.deepseek.com", model: "deepseek-chat" });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("localStorage");
    expect(message).not.toContain(KEY);
  });
});

describe("fetchAvailableModels 检测可用模型", () => {
  const MODELS_BASE_URL = "https://provider.example/v1";
  const MODELS_URL = `${MODELS_BASE_URL}/models`;

  function jsonResponse(payload: unknown, status = 200): Response {
    return new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  async function captureModelsError(input: Parameters<typeof fetchAvailableModels>[0]): Promise<string> {
    const error = await fetchAvailableModels(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    return (error as Error).message;
  }

  it("用 GET 请求 /models 并带 Bearer 认证，解析、trim、去重、排序后返回", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        object: "list",
        data: [
          { id: " zeta-model " },
          { id: "alpha-model" },
          { id: "zeta-model" },
          { id: "   " },
          { id: "" },
          { id: 42 },
          { name: "no-id-field" },
          "beta-model",
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchAvailableModels({
      baseUrl: " https://provider.example/v1/ ",
      apiKey: KEY,
    });

    expect(result).toEqual({
      models: ["alpha-model", "beta-model", "zeta-model"],
      total: 3,
      truncated: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(MODELS_URL);
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({
      Authorization: `Bearer ${KEY}`,
      Accept: "application/json",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("兼容直接数组、data 为对象以及直接返回模型对象的响应", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([{ id: "array-b" }, "array-a"]))
      .mockResolvedValueOnce(jsonResponse({ data: { id: "single-in-data" } }))
      .mockResolvedValueOnce(jsonResponse({ id: "direct-model" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchAvailableModels({ baseUrl: MODELS_BASE_URL, apiKey: KEY }),
    ).resolves.toMatchObject({ models: ["array-a", "array-b"], total: 2, truncated: false });
    await expect(
      fetchAvailableModels({ baseUrl: MODELS_BASE_URL, apiKey: KEY }),
    ).resolves.toMatchObject({ models: ["single-in-data"], total: 1, truncated: false });
    await expect(
      fetchAvailableModels({ baseUrl: MODELS_BASE_URL, apiKey: KEY }),
    ).resolves.toMatchObject({ models: ["direct-model"], total: 1, truncated: false });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("去重排序后最多返回 300 个，并标记截断与服务商返回的总数", async () => {
    const ids = Array.from({ length: 340 }, (_, index) => `model-${String(index).padStart(3, "0")}`);
    const payload = {
      data: [...ids.map((id) => ({ id })), ...ids.slice(0, 20).map((id) => ({ id }))],
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(payload)));

    const result = await fetchAvailableModels({ baseUrl: MODELS_BASE_URL, apiKey: KEY });

    expect(result.total).toBe(340);
    expect(result.truncated).toBe(true);
    expect(result.models).toHaveLength(300);
    expect(result.models[0]).toBe("model-000");
    expect(result.models[299]).toBe("model-299");
    expect(new Set(result.models).size).toBe(300);
  });

  it("缺少 API Key、Base URL 非法或 Key 非法时直接报错且不发起网络请求", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    for (const apiKey of ["", "   ", undefined, null]) {
      await expect(fetchAvailableModels({ baseUrl: MODELS_BASE_URL, apiKey })).rejects.toThrow(
        /请先填写 API Key/,
      );
    }
    await expect(fetchAvailableModels({ baseUrl: "not-a-url", apiKey: KEY })).rejects.toThrow(/Base URL/);
    await expect(
      fetchAvailableModels({ baseUrl: "https://provider.example/v1?a=1", apiKey: KEY }),
    ).rejects.toThrow(/Base URL/);
    await expect(fetchAvailableModels({ baseUrl: MODELS_BASE_URL, apiKey: "short" })).rejects.toThrow(
      /API Key/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("401/403 提示 Key 无效或无权限，404 提示不支持模型列表，其他状态含状态码且不泄露上游正文", async () => {
    const upstreamSecret = "upstream-secret-body-should-never-appear";
    const cases: { status: number; pattern: RegExp }[] = [
      { status: 401, pattern: /API Key 无效或没有权限（HTTP 401）/ },
      { status: 403, pattern: /API Key 无效或没有权限（HTTP 403）/ },
      { status: 404, pattern: /未提供模型列表接口（HTTP 404）.*不支持 \/models/ },
      { status: 500, pattern: /HTTP 500/ },
      { status: 429, pattern: /HTTP 429/ },
    ];

    for (const { status, pattern } of cases) {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ error: { message: upstreamSecret, code: "secret-code" } }, status),
        );
      vi.stubGlobal("fetch", fetchMock);

      const message = await captureModelsError({ baseUrl: MODELS_BASE_URL, apiKey: KEY });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(message).toMatch(pattern);
      expect(message).toMatch(/手动填写/);
      expect(message).not.toContain(KEY);
      expect(message).not.toContain(upstreamSecret);
      expect(message).not.toContain("secret-code");
    }
  });

  it("网络失败（含浏览器 CORS 限制）时提示检查网络/跨域，并说明可继续手填", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);

    const message = await captureModelsError({ baseUrl: MODELS_BASE_URL, apiKey: KEY });

    expect(message).toMatch(/无法连接模型列表接口/);
    expect(message).toMatch(/网络/);
    expect(message).toMatch(/跨域（CORS）/);
    expect(message).toMatch(/手动填写/);
    expect(message).not.toContain(KEY);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("超过注入的超时时间后中止请求并给出超时提示", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const error = new Error("The operation was aborted.");
              error.name = "AbortError";
              reject(error);
            });
          }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const pending = fetchAvailableModels({ baseUrl: MODELS_BASE_URL, apiKey: KEY, timeoutMs: 25 });
      const assertion = expect(pending).rejects.toThrow(/超时/);
      await vi.advanceTimersByTimeAsync(25);
      await assertion;

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
      expect(init.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("响应不是 JSON、格式无法识别或列表为空时提示手动填写，不泄露响应正文", async () => {
    const responseSecret = "upstream-secret-response-body";
    const cases: { response: Response; pattern: RegExp }[] = [
      {
        response: new Response(`<html>${responseSecret}</html>`, {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
        pattern: /无法解析.*手动填写/,
      },
      {
        response: jsonResponse({ error: responseSecret }),
        pattern: /格式无法识别.*手动填写/,
      },
      {
        response: jsonResponse({ data: [{ id: "   " }, { name: "missing-id" }] }),
        pattern: /没有返回任何可用模型.*手动填写/,
      },
      {
        response: jsonResponse({ data: [] }),
        pattern: /没有返回任何可用模型.*手动填写/,
      },
    ];

    for (const { response, pattern } of cases) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      const message = await captureModelsError({ baseUrl: MODELS_BASE_URL, apiKey: KEY });
      expect(message).toMatch(pattern);
      expect(message).not.toContain(KEY);
      expect(message).not.toContain(responseSecret);
    }
  });
});

describe("requestSpeakingFeedback 的浏览器直连流程", () => {
  it("校验输入长度和题目 ID", async () => {
    installWindow();
    await expect(requestSpeakingFeedback("", ANSWER)).rejects.toThrow("缺少口语题目。");
    await expect(requestSpeakingFeedback(QUESTION_ID, "too short")).rejects.toThrow(/至少写 20 个字符/);
    await expect(requestSpeakingFeedback(QUESTION_ID, "a".repeat(6001))).rejects.toThrow(/6000/);
  });

  it("未配置 AI 时抛出含设置页提示的中文错误，且不发起请求", async () => {
    installWindow();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const error = await requestSpeakingFeedback(QUESTION_ID, ANSWER).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("AI 服务未配置");
    expect((error as Error).message).toContain("设置");
    expect((error as Error).message).toBe(AI_CLIENT_NOT_CONFIGURED_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(supabaseMocks.createClient).not.toHaveBeenCalled();
  });

  it("已配置时读取题目、直连服务商、写入 speaking_attempts 并返回同等结构", async () => {
    installWindow();
    saveAIConfig({ apiKey: KEY, baseUrl: "https://provider.example/v1/", model: "unit-test-model" });

    const question: Row = {
      id: QUESTION_ID,
      category: "专业英语",
      question: "Tell me about yourself.",
      question_zh: "请介绍你自己。",
      prompts: ["Your background", 42, "Your motivation"],
      reference_answer: "Reference answer about oncology.",
    };
    const fake = createFakeSupabase({ question });
    supabaseMocks.createClient.mockReturnValue(fake.supabase);

    const feedback = feedbackPayload();
    const fetchMock = vi.fn().mockResolvedValue(aiSuccessResponse(feedback));
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestSpeakingFeedback(` ${QUESTION_ID} `, `  ${ANSWER}  `);

    expect(result.mock).toBe(false);
    expect(result.feedback).toEqual(feedback);
    expect(result.attempt).toMatchObject({
      id: "attempt-1",
      question_id: QUESTION_ID,
      question_snapshot: "Tell me about yourself.",
      question_category: "专业英语",
      reference_snapshot: "Reference answer about oncology.",
      answer_text: ANSWER,
      feedback,
    });

    expect(fake.inserted).toHaveLength(1);
    expect(fake.inserted[0]).toEqual({
      user_id: "user-1",
      question_id: QUESTION_ID,
      question_snapshot: "Tell me about yourself.",
      question_category: "专业英语",
      reference_snapshot: "Reference answer about oncology.",
      answer_text: ANSWER,
      feedback,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://provider.example/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
    });
    const body = JSON.parse(String(init.body)) as {
      model: string;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe("unit-test-model");
    const promptText = body.messages.map((message) => message.content).join("\n");
    expect(promptText).toContain("Tell me about yourself.");
    expect(promptText).toContain("Reference answer about oncology.");
    expect(promptText).toContain(ANSWER);
    expect(promptText).not.toContain("42");
  });

  it("写入 speaking_attempts 失败时提示回答仍保留在页面上", async () => {
    installWindow();
    saveAIConfig({ apiKey: KEY, baseUrl: "https://provider.example/v1", model: "unit-test-model" });
    const fake = createFakeSupabase({
      question: {
        id: QUESTION_ID,
        category: "专业英语",
        question: "Tell me about yourself.",
        question_zh: "请介绍你自己。",
        prompts: [],
        reference_answer: "Reference answer.",
      },
      insertError: { message: "row-level security policy" },
    });
    supabaseMocks.createClient.mockReturnValue(fake.supabase);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(aiSuccessResponse(feedbackPayload())));

    await expect(requestSpeakingFeedback(QUESTION_ID, ANSWER)).rejects.toThrow(
      "保存反馈时遇到问题，请稍后重试。你的回答仍保留在页面上。",
    );
  });

  it("题目不存在时提示没有找到", async () => {
    installWindow();
    saveAIConfig({ apiKey: KEY, baseUrl: "https://provider.example/v1", model: "unit-test-model" });
    const fake = createFakeSupabase({ question: null });
    supabaseMocks.createClient.mockReturnValue(fake.supabase);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestSpeakingFeedback(QUESTION_ID, ANSWER)).rejects.toThrow("没有找到这道口语题。");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
