import { afterEach, describe, expect, it, vi } from "vitest";
import { AIServiceError, callAICompatible, getSpeakingFeedback } from "../src/lib/ai";

const CONFIG = {
  apiKey: "unit-test-only-provider-key",
  baseUrl: "https://provider.example/v1/",
  model: "unit-test-model",
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function successBody(content: string) {
  return { choices: [{ message: { content } }] };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("callAICompatible 的服务商配置与回退", () => {
  it("按传入的 {apiKey, baseUrl, model} 调用，并在 400 时去掉 response_format 重试一次", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(400, { error: { message: "response_format is not supported" } }),
      )
      .mockResolvedValueOnce(jsonResponse(200, successBody('```json\n{"ok":true}\n```')));
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await callAICompatible([{ role: "user", content: "ping" }], 321, 0.2, CONFIG);

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://provider.example/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      Authorization: "Bearer unit-test-only-provider-key",
      "Content-Type": "application/json",
    });
    const firstBody = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(firstBody).toMatchObject({
      model: "unit-test-model",
      messages: [{ role: "user", content: "ping" }],
      temperature: 0.2,
      max_tokens: 321,
      response_format: { type: "json_object" },
    });

    const secondInit = fetchMock.mock.calls[1][1] as RequestInit;
    const secondBody = JSON.parse(String(secondInit.body)) as Record<string, unknown>;
    expect(secondBody).not.toHaveProperty("response_format");
    expect(secondBody).toMatchObject({
      model: "unit-test-model",
      messages: [{ role: "user", content: "ping" }],
      temperature: 0.2,
      max_tokens: 321,
    });
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CONFIG.apiKey);
  });

  it("422 也回退；非 400/422 但错误文本明确不支持 response_format 时同样回退一次", async () => {
    const cases: [number, string][] = [
      [422, "Unprocessable entity"],
      [500, "response_format is not supported"],
    ];
    for (const [status, message] of cases) {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(status, { error: { message } }))
        .mockResolvedValueOnce(jsonResponse(200, successBody('{"ok":true}')));
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(console, "warn").mockImplementation(() => {});

      await expect(callAICompatible([{ role: "user", content: "ping" }], 10, 0, CONFIG)).resolves.toEqual({
        ok: true,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const secondBody = JSON.parse(
        String((fetchMock.mock.calls[1][1] as RequestInit).body),
      ) as Record<string, unknown>;
      expect(secondBody).not.toHaveProperty("response_format");
    }
  });

  it("回退后仍失败时最多请求两次，不继续重试", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(400, { error: { message: "bad request" } }))
      .mockResolvedValueOnce(jsonResponse(400, { error: { message: "still bad" } }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(callAICompatible([{ role: "user", content: "ping" }], 100, 0, CONFIG)).rejects.toMatchObject({
      name: "AIServiceError",
      status: 502,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(
      String((fetchMock.mock.calls[1][1] as RequestInit).body),
    ) as Record<string, unknown>;
    expect(secondBody).not.toHaveProperty("response_format");
  });

  it.each([401, 429, 500, 404])("HTTP %i 等其他错误不回退，只请求一次", async (status) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(status, { error: { message: "not retryable" } }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(callAICompatible([{ role: "user", content: "ping" }], 100, 0, CONFIG)).rejects.toMatchObject({
      name: "AIServiceError",
      status: 502,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("缺少 API Key 时返回 503 且不发出网络请求", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      callAICompatible([{ role: "user", content: "ping" }], 100, 0, {
        apiKey: "   ",
        baseUrl: CONFIG.baseUrl,
        model: CONFIG.model,
      }),
    ).rejects.toMatchObject({ name: "AIServiceError", status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("未显式传配置时回退 env：AI_* 优先，URL 使用 env base", async () => {
    vi.stubEnv("AI_MOCK_RESPONSES", "false");
    vi.stubEnv("AI_API_KEY", "unit-test-env-key");
    vi.stubEnv("AI_BASE_URL", "https://env-provider.example/v1/");
    vi.stubEnv("AI_MODEL", "env-model");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("DEEPSEEK_BASE_URL", "");
    vi.stubEnv("DEEPSEEK_MODEL", "");
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, successBody('{"ok":true}')));
    vi.stubGlobal("fetch", fetchMock);

    await expect(callAICompatible([{ role: "user", content: "ping" }], 12, 0.1)).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://env-provider.example/v1/chat/completions");
    expect(init.headers).toMatchObject({ Authorization: "Bearer unit-test-env-key" });
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "env-model" });
  });

  it("兼容旧式 apiKey 字符串参数：base/model 继续回退 env（旧 DEEPSEEK_* 可用）", async () => {
    vi.stubEnv("AI_MOCK_RESPONSES", "false");
    vi.stubEnv("AI_API_KEY", "");
    vi.stubEnv("AI_BASE_URL", "");
    vi.stubEnv("AI_MODEL", "");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    vi.stubEnv("DEEPSEEK_BASE_URL", "https://legacy-provider.example/v1/");
    vi.stubEnv("DEEPSEEK_MODEL", "legacy-model");
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, successBody('{"ok":true}')));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      callAICompatible([{ role: "user", content: "ping" }], 10, 0.2, "unit-test-legacy-string-key"),
    ).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://legacy-provider.example/v1/chat/completions");
    expect(init.headers).toMatchObject({ Authorization: "Bearer unit-test-legacy-string-key" });
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "legacy-model" });
  });

  it("AI_MOCK_RESPONSES=true 时不调用真实 AI，返回演示反馈", async () => {
    vi.stubEnv("AI_MOCK_RESPONSES", "true");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const feedback = await getSpeakingFeedback(
      {
        question: "Tell me about yourself.",
        questionZh: "请介绍你自己。",
        prompts: [],
        referenceAnswer: "Reference answer.",
        answer: "This is a unit-test answer that is definitely long enough.",
      },
      CONFIG,
    );

    expect(feedback.highlight).toContain("演示反馈");
    expect(feedback.suggestions).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("50s 未返回时中止请求并返回 504 超时错误", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        });
      });
      vi.stubGlobal("fetch", fetchMock);

      const pending = callAICompatible([{ role: "user", content: "ping" }], 10, 0, CONFIG);
      const assertion = expect(pending).rejects.toBeInstanceOf(AIServiceError);
      const statusAssertion = expect(pending).rejects.toMatchObject({ status: 504 });
      await vi.advanceTimersByTimeAsync(50_000);
      await assertion;
      await statusAssertion;
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
