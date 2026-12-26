/**
 * OpenAI 兼容 AI 服务配置的纯函数模块。
 *
 * 这里不读取 cookie / env，也不依赖 next/headers 或 node:crypto，
 * 因此可被客户端设置页、服务端代码与 Vitest 单元测试共用。
 */

export const DEFAULT_AI_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_AI_MODEL = "deepseek-chat";

export const AI_BASE_URL_MAX_LENGTH = 2048;
export const AI_MODEL_MAX_LENGTH = 120;
export const AI_KEY_MIN_LENGTH = 8;
export const AI_KEY_MAX_LENGTH = 300;

export type AIConfigSource = "mock" | "env" | "cookie" | "none";

export type ResolvedAIConfig = {
  key: string | null;
  source: AIConfigSource;
  baseUrl: string;
  model: string;
};

export type AIConfigValues = { baseUrl: string; model: string };

/** 仅需传入服务端 process.env 或测试替身；未列出的变量会被忽略。 */
export type AIEnvironment = Readonly<Record<string, string | undefined>>;

export type AIProviderPresetId =
  | "deepseek"
  | "openai"
  | "qwen"
  | "zhipu"
  | "kimi"
  | "siliconflow"
  | "custom";

export type AIProviderPreset = {
  id: AIProviderPresetId;
  label: string;
  baseUrl: string;
  model: string;
};

/**
 * 预设只用于填充 Base URL 与模型名，不绑定任何 Key。
 * 各服务商的模型可能调整或下线，实际可用模型以服务商控制台与文档为准。
 */
export const AI_PROVIDER_PRESETS: readonly AIProviderPreset[] = [
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" },
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  {
    id: "qwen",
    label: "通义千问 / 阿里云百炼",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
  {
    id: "zhipu",
    label: "智谱 BigModel",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
  },
  {
    id: "kimi",
    label: "Kimi / 月之暗面",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "kimi-k3.1-pro",
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "deepseek-ai/DeepSeek-V3",
  },
  { id: "custom", label: "自定义", baseUrl: "", model: "" },
];

export type AIFieldResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const INVALID_BASE_URL_MESSAGE = `请输入有效的 Base URL：需要是 http/https 地址（最多 ${AI_BASE_URL_MAX_LENGTH} 个字符），不支持查询参数、锚点或内嵌账号密码。`;
export const INVALID_MODEL_MESSAGE = `请输入有效的模型名称：1–${AI_MODEL_MAX_LENGTH} 个字符，且不能包含换行。`;
export const INVALID_API_KEY_MESSAGE = `请输入有效的 API Key：长度 ${AI_KEY_MIN_LENGTH}–${AI_KEY_MAX_LENGTH} 个字符，且不能包含空格或换行。`;

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

/**
 * 校验并规范化 OpenAI 兼容接口的 Base URL：
 * 仅允许 http/https，保留端口与路径，去掉末尾斜杠；允许 localhost / 内网地址方便本地服务。
 * 不接受内嵌账号密码、query 与 hash（应用固定在该地址后追加 /chat/completions）。
 * 非法时返回 null。
 */
export function normalizeBaseUrl(input: unknown): string | null {
  if (typeof input !== "string" || hasControlCharacters(input)) return null;
  const raw = input.trim();
  if (!raw || raw.length > AI_BASE_URL_MAX_LENGTH || /\s/.test(raw)) return null;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  if (url.username || url.password || url.search || url.hash) return null;

  const pathname = url.pathname.replace(/\/+$/, "");
  const normalized = `${url.protocol}//${url.host}${pathname}`;
  return normalized.length <= AI_BASE_URL_MAX_LENGTH ? normalized : null;
}

export function validateBaseUrlInput(input: unknown): AIFieldResult<string> {
  const value = normalizeBaseUrl(input);
  if (!value) return { ok: false, error: INVALID_BASE_URL_MESSAGE };
  return { ok: true, value };
}

/**
 * 校验模型名：去掉首尾空白后长度 1–120，不能含换行或其他控制字符。
 * 非法时返回 null。
 */
export function normalizeModel(input: unknown): string | null {
  if (typeof input !== "string" || hasControlCharacters(input)) return null;
  const value = input.trim();
  if (!value || value.length > AI_MODEL_MAX_LENGTH) return null;
  return value;
}

export function validateModelInput(input: unknown): AIFieldResult<string> {
  const value = normalizeModel(input);
  if (!value) return { ok: false, error: INVALID_MODEL_MESSAGE };
  return { ok: true, value };
}

/** API Key：8–300 个字符，不能包含空格、换行或其他空白。不修改原值。 */
export function validateApiKeyInput(input: unknown): AIFieldResult<string> {
  if (
    typeof input !== "string" ||
    input.length < AI_KEY_MIN_LENGTH ||
    input.length > AI_KEY_MAX_LENGTH ||
    /\s/.test(input) ||
    hasControlCharacters(input)
  ) {
    return { ok: false, error: INVALID_API_KEY_MESSAGE };
  }
  return { ok: true, value: input };
}

/** 仓库示例里的占位 Key（如 sk-YOUR_AI_API_KEY）不应被当作真实环境变量 Key。 */
export function isPlaceholderAPIKey(value: string): boolean {
  return value.toUpperCase().includes("YOUR_");
}

function envValue(env: AIEnvironment, name: string): string {
  const value = env[name];
  return typeof value === "string" ? value.trim() : "";
}

function envAPIKey(env: AIEnvironment, name: string): string | null {
  const value = envValue(env, name);
  if (!value || isPlaceholderAPIKey(value)) return null;
  return value;
}

export function isMockAIEnabled(env: AIEnvironment): boolean {
  return envValue(env, "AI_MOCK_RESPONSES") === "true";
}

/**
 * 只按环境变量（不读 cookie）解析一套完整配置。
 * 每个字段优先 AI_*，未设置/非法时回退旧 DEEPSEEK_*，再回退默认值；
 * 演示模式优先于任何 Key，不返回 Key。
 */
export function resolveAIConfigFromEnv(env: AIEnvironment): ResolvedAIConfig {
  const baseUrl =
    normalizeBaseUrl(envValue(env, "AI_BASE_URL")) ??
    normalizeBaseUrl(envValue(env, "DEEPSEEK_BASE_URL")) ??
    DEFAULT_AI_BASE_URL;
  const model =
    normalizeModel(envValue(env, "AI_MODEL")) ??
    normalizeModel(envValue(env, "DEEPSEEK_MODEL")) ??
    DEFAULT_AI_MODEL;
  const key = envAPIKey(env, "AI_API_KEY") ?? envAPIKey(env, "DEEPSEEK_API_KEY");

  if (isMockAIEnabled(env)) return { key: null, source: "mock", baseUrl, model };
  if (key) return { key, source: "env", baseUrl, model };
  return { key: null, source: "none", baseUrl, model };
}

/**
 * 合并“环境变量 + 当前浏览器保存的 cookie”并按整套来源解析。
 *
 * 优先级：演示模式 → 环境变量 Key → cookie Key → 未配置。
 * Key 来自 cookie 时，baseUrl/model 只取用户保存的 cookie 配置（缺省回退 DeepSeek 默认值），
 * 不会与 env 的 base/model 合并，也不会被 DEEPSEEK_BASE_URL / DEEPSEEK_MODEL 覆盖。
 */
export function resolveAIConfigFromSources(input: {
  env: AIEnvironment;
  cookieKey: string | null;
  cookieConfig: AIConfigValues | null;
}): ResolvedAIConfig {
  const envResolved = resolveAIConfigFromEnv(input.env);
  if (envResolved.source === "mock" || envResolved.source === "env") return envResolved;

  const cookieKey = input.cookieKey?.trim() ?? "";
  if (!cookieKey) return envResolved;

  return {
    key: cookieKey,
    source: "cookie",
    baseUrl: normalizeBaseUrl(input.cookieConfig?.baseUrl) ?? DEFAULT_AI_BASE_URL,
    model: normalizeModel(input.cookieConfig?.model) ?? DEFAULT_AI_MODEL,
  };
}

/** 解析加密 cookie 中的 JSON 配置（{baseUrl, model}）；任何字段非法都返回 null。 */
export function parseAIConfigValue(payload: string): AIConfigValues | null {
  let raw: unknown;
  try {
    raw = JSON.parse(payload) as unknown;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as { baseUrl?: unknown; model?: unknown };
  const baseUrl = normalizeBaseUrl(candidate.baseUrl);
  const model = normalizeModel(candidate.model);
  if (!baseUrl || !model) return null;
  return { baseUrl, model };
}

/** 序列化要写入加密配置 cookie 的内容；只包含 baseUrl/model，不包含 Key。 */
export function serializeAIConfigValue(config: AIConfigValues): string {
  return JSON.stringify({ baseUrl: config.baseUrl, model: config.model });
}

/**
 * 在规范化后的 Base URL 后追加 /chat/completions。
 * 兼容根路径（https://api.deepseek.com）与带版本前缀（https://api.openai.com/v1）。
 */
export function buildChatCompletionsUrl(baseUrl: string): string {
  const normalized = normalizeBaseUrl(baseUrl) ?? DEFAULT_AI_BASE_URL;
  return `${normalized}/chat/completions`;
}

/**
 * 判断是否应去掉 response_format 后重试一次：
 * - 400 / 422 视为请求字段不被接受，允许回退一次；
 * - 其他状态码只在错误文本明确指向 response_format / json_object / JSON 模式不受支持时回退；
 * - 认证、限流、5xx 等其他错误不回退。
 */
export function shouldRetryWithoutResponseFormat(status: number, errorBody: string): boolean {
  if (status === 400 || status === 422) return true;
  const text = (errorBody || "").toLowerCase();
  if (!text) return false;
  const mentionsFormat =
    text.includes("response_format") ||
    text.includes("json_object") ||
    text.includes("json mode") ||
    text.includes("json_mode");
  if (!mentionsFormat) return false;
  return /unsupported|not supported|not support|does not support|doesn't support|不支持|unknown|unrecognized|invalid/.test(
    text,
  );
}

/** 根据 Base URL 推断设置页应选中的服务商预设；匹配不上时返回 custom。 */
export function presetIdForBaseUrl(baseUrl: string): AIProviderPresetId {
  const normalized = normalizeBaseUrl(baseUrl);
  const match = normalized
    ? AI_PROVIDER_PRESETS.find((preset) => preset.id !== "custom" && preset.baseUrl === normalized)
    : undefined;
  return match?.id ?? "custom";
}
