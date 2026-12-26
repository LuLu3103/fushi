import { describe, expect, it } from "vitest";
import {
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  buildChatCompletionsUrl,
  isMockAIEnabled,
  normalizeBaseUrl,
  normalizeModel,
  parseAIConfigValue,
  presetIdForBaseUrl,
  resolveAIConfigFromEnv,
  resolveAIConfigFromSources,
  serializeAIConfigValue,
  shouldRetryWithoutResponseFormat,
  validateApiKeyInput,
  validateBaseUrlInput,
  validateModelInput,
} from "../src/lib/ai-config";

const COOKIE_KEY = "unit-test-cookie-key";
const COOKIE_CONFIG = { baseUrl: "https://cookie-provider.example/v1", model: "cookie-model" };

describe("normalizeBaseUrl / validateBaseUrlInput", () => {
  it("去首尾空白与末尾斜杠，并兼容根路径、带版本路径与本地地址", () => {
    expect(normalizeBaseUrl("  https://api.deepseek.com/  ")).toBe("https://api.deepseek.com");
    expect(normalizeBaseUrl("https://api.deepseek.com///")).toBe("https://api.deepseek.com");
    expect(normalizeBaseUrl("https://api.openai.com/v1/")).toBe("https://api.openai.com/v1");
    expect(normalizeBaseUrl("https://dashscope.aliyuncs.com/compatible-mode/v1/")).toBe(
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
    );
    expect(normalizeBaseUrl("HTTPS://API.DeepSeek.com/V1/")).toBe("https://api.deepseek.com/V1");
    expect(normalizeBaseUrl("http://localhost:11434/v1/")).toBe("http://localhost:11434/v1");
    expect(normalizeBaseUrl("http://127.0.0.1:8000")).toBe("http://127.0.0.1:8000");
    expect(normalizeBaseUrl("http://[::1]:8000/v1")).toBe("http://[::1]:8000/v1");
  });

  it("拒绝非 http/https、缺 host、内嵌凭据、query/hash、空白与过长地址", () => {
    const invalid: unknown[] = [
      "",
      "   ",
      "api.deepseek.com",
      "javascript:alert(1)",
      "data:text/plain,hello",
      "file:///etc/passwd",
      "ftp://example.com/v1",
      "https://",
      "https://api.openai.com/v1?api-version=1",
      "https://api.openai.com/v1#section",
      "https://user:pass@api.openai.com/v1",
      "https://api.openai.com/v1 path",
      "https://api.openai.com/v1\n/path",
      `https://example.com/${"a".repeat(2048)}`,
      123,
      null,
    ];
    for (const value of invalid) {
      expect(normalizeBaseUrl(value), String(value)).toBeNull();
      expect(validateBaseUrlInput(value).ok, String(value)).toBe(false);
    }
  });

  it("校验通过时返回规范化地址；失败时给出可读错误", () => {
    expect(validateBaseUrlInput("https://api.openai.com/v1/")).toEqual({
      ok: true,
      value: "https://api.openai.com/v1",
    });
    const failure = validateBaseUrlInput("javascript:alert(1)");
    expect(failure.ok).toBe(false);
    if (!failure.ok) expect(failure.error).toContain("http/https");
  });
});

describe("模型与 API Key 校验", () => {
  it("模型名 trim 后长度 1–120，拒绝空值、控制字符与超长", () => {
    expect(normalizeModel("  gpt-4o-mini  ")).toBe("gpt-4o-mini");
    expect(normalizeModel("a".repeat(120))).toBe("a".repeat(120));
    for (const value of ["", "   ", "a".repeat(121), "gpt-4o\nmini", "gpt-4o\r", "\tgpt-4o", 42, null, undefined]) {
      expect(normalizeModel(value), String(value)).toBeNull();
    }
    expect(validateModelInput("qwen-plus")).toEqual({ ok: true, value: "qwen-plus" });
    expect(validateModelInput("bad\nmodel").ok).toBe(false);
  });

  it("API Key 必须 8–300 字符且不含空白；不修改原值", () => {
    expect(validateApiKeyInput("unit-test-key")).toEqual({ ok: true, value: "unit-test-key" });
    expect(validateApiKeyInput("12345678").ok).toBe(true);
    expect(validateApiKeyInput("a".repeat(300)).ok).toBe(true);
    for (const value of [
      "1234567",
      "a".repeat(301),
      "unit test key",
      "unit-test-key\n",
      " unit-test-key",
      "unit-test\tkey",
      12345678,
      null,
      undefined,
    ]) {
      expect(validateApiKeyInput(value).ok, String(value)).toBe(false);
    }
  });
});

describe("来源优先级（resolveAIConfigFromEnv / resolveAIConfigFromSources）", () => {
  it("AI_MOCK_RESPONSES=true 最优先，不返回 Key", () => {
    const env = {
      AI_MOCK_RESPONSES: "true",
      AI_API_KEY: "unit-test-env-key",
      AI_BASE_URL: "https://env-provider.example/v1",
      AI_MODEL: "env-model",
      DEEPSEEK_API_KEY: "unit-test-legacy-key",
    };
    expect(isMockAIEnabled(env)).toBe(true);
    expect(resolveAIConfigFromEnv(env)).toEqual({
      key: null,
      source: "mock",
      baseUrl: "https://env-provider.example/v1",
      model: "env-model",
    });
    expect(resolveAIConfigFromSources({ env, cookieKey: COOKIE_KEY, cookieConfig: COOKIE_CONFIG }).source).toBe("mock");
  });

  it("环境变量优先：AI_* 优先于 DEEPSEEK_*，也优先于 cookie；env 来源不合并 cookie 的 base/model", () => {
    const env = {
      AI_API_KEY: "unit-test-env-key",
      AI_BASE_URL: "https://env-provider.example/v1/",
      AI_MODEL: "env-model",
      DEEPSEEK_API_KEY: "unit-test-legacy-key",
      DEEPSEEK_BASE_URL: "https://legacy-provider.example",
      DEEPSEEK_MODEL: "legacy-model",
    };
    const expected = {
      key: "unit-test-env-key",
      source: "env" as const,
      baseUrl: "https://env-provider.example/v1",
      model: "env-model",
    };
    expect(resolveAIConfigFromEnv(env)).toEqual(expected);
    expect(resolveAIConfigFromSources({ env, cookieKey: COOKIE_KEY, cookieConfig: COOKIE_CONFIG })).toEqual(expected);
  });

  it("只有旧 DEEPSEEK_* 时仍被识别为 env，并回退默认或旧变量中的 base/model", () => {
    expect(
      resolveAIConfigFromSources({
        env: { DEEPSEEK_API_KEY: "unit-test-legacy-key" },
        cookieKey: COOKIE_KEY,
        cookieConfig: COOKIE_CONFIG,
      }),
    ).toEqual({
      key: "unit-test-legacy-key",
      source: "env",
      baseUrl: DEFAULT_AI_BASE_URL,
      model: DEFAULT_AI_MODEL,
    });

    expect(
      resolveAIConfigFromEnv({
        DEEPSEEK_API_KEY: "unit-test-legacy-key",
        DEEPSEEK_BASE_URL: "https://legacy-provider.example/v1/",
        DEEPSEEK_MODEL: "legacy-model",
      }),
    ).toEqual({
      key: "unit-test-legacy-key",
      source: "env",
      baseUrl: "https://legacy-provider.example/v1",
      model: "legacy-model",
    });
  });

  it("新变量留空或为占位符时回退旧变量；AI_BASE_URL/AI_MODEL 独立回退", () => {
    expect(
      resolveAIConfigFromEnv({
        AI_API_KEY: "sk-YOUR_AI_API_KEY",
        DEEPSEEK_API_KEY: "unit-test-legacy-key",
        AI_BASE_URL: "https://env-provider.example/v1/",
        DEEPSEEK_MODEL: "legacy-model",
      }),
    ).toEqual({
      key: "unit-test-legacy-key",
      source: "env",
      baseUrl: "https://env-provider.example/v1",
      model: "legacy-model",
    });

    expect(
      resolveAIConfigFromEnv({
        AI_API_KEY: "unit-test-env-key",
        DEEPSEEK_API_KEY: "sk-YOUR_DEEPSEEK_API_KEY",
      }),
    ).toEqual({ key: "unit-test-env-key", source: "env", baseUrl: DEFAULT_AI_BASE_URL, model: DEFAULT_AI_MODEL });
  });

  it("非法 env base/model 回退默认值；只有占位符 Key 时视为未配置", () => {
    expect(
      resolveAIConfigFromEnv({
        AI_API_KEY: "unit-test-env-key",
        AI_BASE_URL: "javascript:alert(1)",
        AI_MODEL: "bad\nmodel",
      }),
    ).toEqual({ key: "unit-test-env-key", source: "env", baseUrl: DEFAULT_AI_BASE_URL, model: DEFAULT_AI_MODEL });
    expect(
      resolveAIConfigFromEnv({
        AI_API_KEY: "sk-YOUR_AI_API_KEY",
        DEEPSEEK_API_KEY: "sk-YOUR_DEEPSEEK_API_KEY",
      }).source,
    ).toBe("none");
  });

  it("cookie Key 来源：base/model 使用用户保存的 cookie 配置，不被 env 的 base/model 覆盖", () => {
    const env = {
      DEEPSEEK_BASE_URL: "https://legacy-provider.example/v1",
      DEEPSEEK_MODEL: "env-model",
      AI_BASE_URL: "https://env-provider.example/v1",
      AI_MODEL: "env-model",
      AI_API_KEY: "sk-YOUR_AI_API_KEY",
    };
    expect(resolveAIConfigFromSources({ env, cookieKey: COOKIE_KEY, cookieConfig: COOKIE_CONFIG })).toEqual({
      key: COOKIE_KEY,
      source: "cookie",
      baseUrl: COOKIE_CONFIG.baseUrl,
      model: COOKIE_CONFIG.model,
    });
  });

  it("旧版只有 study_ai_key cookie（无配置 cookie）时回退 DeepSeek 默认 base/model，而非 env base/model", () => {
    expect(
      resolveAIConfigFromSources({
        env: { DEEPSEEK_BASE_URL: "https://legacy-provider.example/v1", DEEPSEEK_MODEL: "env-model" },
        cookieKey: COOKIE_KEY,
        cookieConfig: null,
      }),
    ).toEqual({ key: COOKIE_KEY, source: "cookie", baseUrl: DEFAULT_AI_BASE_URL, model: DEFAULT_AI_MODEL });
  });

  it("没有任何 Key 时为 none（不因 env base/model 或孤立配置 cookie 变成已配置）", () => {
    expect(
      resolveAIConfigFromSources({
        env: { AI_BASE_URL: "https://env-provider.example/v1", AI_MODEL: "env-model" },
        cookieKey: null,
        cookieConfig: COOKIE_CONFIG,
      }),
    ).toEqual({
      key: null,
      source: "none",
      baseUrl: "https://env-provider.example/v1",
      model: "env-model",
    });
  });
});

describe("加密配置 cookie 载荷（纯函数）", () => {
  it("序列化只含 baseUrl 与 model，不含额外字段", () => {
    expect(JSON.parse(serializeAIConfigValue({ baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" }))).toEqual({
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
    });
  });

  it("解析时规范化并忽略多余字段；非法 JSON / 非法字段返回 null", () => {
    expect(
      parseAIConfigValue(
        JSON.stringify({ baseUrl: "https://api.openai.com/v1/", model: " gpt-4o-mini ", apiKey: "should-be-ignored" }),
      ),
    ).toEqual({ baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" });

    for (const payload of [
      "",
      "not-json",
      "null",
      "[]",
      JSON.stringify({ baseUrl: "https://api.openai.com/v1" }),
      JSON.stringify({ baseUrl: "javascript:alert(1)", model: "gpt-4o-mini" }),
      JSON.stringify({ baseUrl: "https://api.openai.com/v1", model: "" }),
      JSON.stringify({ baseUrl: "https://api.openai.com/v1", model: "bad\nmodel" }),
    ]) {
      expect(parseAIConfigValue(payload), payload).toBeNull();
    }
  });
});

describe("buildChatCompletionsUrl", () => {
  it("去尾斜杠后追加 /chat/completions，兼容 DeepSeek 根路径与 OpenAI /v1", () => {
    expect(buildChatCompletionsUrl("https://api.deepseek.com")).toBe("https://api.deepseek.com/chat/completions");
    expect(buildChatCompletionsUrl("https://api.deepseek.com/")).toBe("https://api.deepseek.com/chat/completions");
    expect(buildChatCompletionsUrl("https://api.openai.com/v1/")).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
    expect(buildChatCompletionsUrl("https://dashscope.aliyuncs.com/compatible-mode/v1")).toBe(
      "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    );
    expect(buildChatCompletionsUrl("http://localhost:11434/v1")).toBe(
      "http://localhost:11434/v1/chat/completions",
    );
  });

  it("非法 base 不会拼接出危险协议地址", () => {
    expect(buildChatCompletionsUrl("javascript:alert(1)")).toBe(`${DEFAULT_AI_BASE_URL}/chat/completions`);
  });
});

describe("shouldRetryWithoutResponseFormat", () => {
  it("400/422 允许去掉 response_format 重试一次", () => {
    expect(shouldRetryWithoutResponseFormat(400, "")).toBe(true);
    expect(shouldRetryWithoutResponseFormat(422, "")).toBe(true);
    expect(shouldRetryWithoutResponseFormat(400, '{"error":{"message":"model not found"}}')).toBe(true);
  });

  it("错误文本明确表示不支持 response_format / json_object 时，其他状态码也允许回退", () => {
    expect(shouldRetryWithoutResponseFormat(500, "response_format is not supported")).toBe(true);
    expect(shouldRetryWithoutResponseFormat(404, "Unrecognized request argument: json_object")).toBe(true);
    expect(shouldRetryWithoutResponseFormat(400, "该模型不支持 response_format 参数")).toBe(true);
  });

  it("认证、限流、普通服务端错误等其他错误不重试", () => {
    expect(shouldRetryWithoutResponseFormat(401, "invalid api key")).toBe(false);
    expect(shouldRetryWithoutResponseFormat(403, "forbidden")).toBe(false);
    expect(shouldRetryWithoutResponseFormat(429, "rate limit exceeded")).toBe(false);
    expect(shouldRetryWithoutResponseFormat(500, "internal server error")).toBe(false);
    expect(shouldRetryWithoutResponseFormat(404, "model not found")).toBe(false);
    expect(shouldRetryWithoutResponseFormat(503, "service unavailable")).toBe(false);
  });
});

describe("服务商预设", () => {
  it("至少包含 DeepSeek、OpenAI、通义千问、智谱、Kimi、硅基流动与自定义", () => {
    const ids = AI_PROVIDER_PRESETS.map((preset) => preset.id);
    expect(ids).toEqual(["deepseek", "openai", "qwen", "zhipu", "kimi", "siliconflow", "custom"]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("预设的 baseUrl/model 都能通过校验，且 Base URL 能匹配回对应预设", () => {
    for (const preset of AI_PROVIDER_PRESETS) {
      if (preset.id === "custom") {
        expect(preset.baseUrl).toBe("");
        expect(preset.model).toBe("");
        continue;
      }
      expect(normalizeBaseUrl(preset.baseUrl)).toBe(preset.baseUrl);
      expect(normalizeModel(preset.model)).toBe(preset.model);
      expect(presetIdForBaseUrl(`${preset.baseUrl}/`)).toBe(preset.id);
    }
    expect(presetIdForBaseUrl("http://localhost:11434/v1")).toBe("custom");
    expect(presetIdForBaseUrl("not-a-url")).toBe("custom");
  });
});
