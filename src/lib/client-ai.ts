"use client";

/**
 * 纯静态站点使用的浏览器端 AI 配置与口语请求。
 *
 * 浏览器模式下没有 Next.js API 路由：AI 配置（含 API Key）只保存在当前浏览器的
 * localStorage 中，口语反馈由浏览器直接调用用户填写的 OpenAI 兼容服务商。
 * 本站服务端不会收到、保存或转发 API Key。
 */
import {
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  normalizeBaseUrl,
  normalizeModel,
  presetIdForBaseUrl,
  validateApiKeyInput,
  validateBaseUrlInput,
  validateModelInput,
  type AIProviderPresetId,
} from "./ai-config";
import { AIServiceError, getSpeakingFeedback } from "./ai";
import { createClient } from "./supabase/client";
import type { SpeakingAttempt, SpeakingFeedback } from "./types";

/** 当前浏览器中保存完整 AI 配置的 localStorage 键名。 */
export const AI_CONFIG_STORAGE_KEY = "fushi_ai_config_v1";

/** 保存在 localStorage 中的完整配置；只在浏览器内存与本地存储中使用，不回传服务端。 */
export type AIClientConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
  provider?: AIProviderPresetId;
};

/** 设置页等 UI 使用的状态摘要，不包含 API Key。 */
export type AIClientConfigStatus = {
  configured: boolean;
  source: "localStorage" | "none";
  baseUrl: string;
  model: string;
  hasKey: boolean;
  provider: AIProviderPresetId;
};

export const AI_CLIENT_NOT_CONFIGURED_MESSAGE =
  "AI 服务未配置：请先到“设置”页填写 API Key、Base URL 与模型，并保存到当前浏览器后再试。";

const MISSING_API_KEY_MESSAGE = "请填写 API Key：长度 8–300 个字符，且不能包含空格或换行。";
const STORAGE_UNAVAILABLE_MESSAGE =
  "无法访问浏览器本地存储（localStorage），请检查浏览器的隐私或存储设置后重试。";
const STORAGE_SAVE_FAILED_MESSAGE =
  "保存 AI 配置到当前浏览器失败：localStorage 不可用或空间不足，请检查浏览器设置后重试。";
const STORAGE_CLEAR_FAILED_MESSAGE = "清除当前浏览器保存的 AI 配置失败，请稍后重试。";

const AI_PROVIDER_IDS: ReadonlySet<string> = new Set(AI_PROVIDER_PRESETS.map((preset) => preset.id));

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** SSR 或浏览器禁用本地存储时返回 null，不抛出。 */
function getBrowserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * 把任意来源（localStorage 中的 JSON）规范化为完整配置。
 * apiKey、baseUrl、model 任一缺失或非法都视为未配置，避免使用半套配置发请求。
 */
export function normalizeAIClientConfig(raw: unknown): AIClientConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw as { apiKey?: unknown; baseUrl?: unknown; model?: unknown; provider?: unknown };
  const baseUrl = normalizeBaseUrl(candidate.baseUrl);
  const model = normalizeModel(candidate.model);
  const apiKey = validateApiKeyInput(candidate.apiKey);
  if (!baseUrl || !model || !apiKey.ok) return null;
  const provider =
    typeof candidate.provider === "string" && AI_PROVIDER_IDS.has(candidate.provider)
      ? (candidate.provider as AIProviderPresetId)
      : presetIdForBaseUrl(baseUrl);
  return { apiKey: apiKey.value, baseUrl, model, provider };
}

/**
 * 读取当前浏览器保存的完整配置（包含 Key，仅供请求与持久化逻辑使用）。
 * 未配置、JSON 损坏、字段非法、localStorage 不可用或 SSR 时一律返回 null。
 */
export function readAIConfig(): AIClientConfig | null {
  const storage = getBrowserStorage();
  if (!storage) return null;

  let stored: string | null;
  try {
    stored = storage.getItem(AI_CONFIG_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!stored) return null;

  try {
    return normalizeAIClientConfig(JSON.parse(stored) as unknown);
  } catch {
    return null;
  }
}

/**
 * 读取不含 API Key 的配置状态，供设置页与页面提示使用。
 * 未配置时返回默认的 DeepSeek Base URL / 模型，与旧设置页的回退表现一致。
 */
export function getAIConfigStatus(): AIClientConfigStatus {
  const config = readAIConfig();
  const baseUrl = config?.baseUrl ?? DEFAULT_AI_BASE_URL;
  const model = config?.model ?? DEFAULT_AI_MODEL;
  return {
    configured: Boolean(config),
    source: config ? "localStorage" : "none",
    baseUrl,
    model,
    hasKey: Boolean(config?.apiKey),
    provider: config?.provider ?? presetIdForBaseUrl(baseUrl),
  };
}

export type SaveAIConfigInput = {
  /** 留空时保留当前浏览器已保存的 Key；首次保存必须填写。 */
  apiKey?: string | null;
  baseUrl: string;
  model: string;
};

/**
 * 校验并保存 AI 配置到当前浏览器的 localStorage。
 * 失败时抛出中文错误；错误信息不包含 API Key 原文。
 */
export function saveAIConfig(input: SaveAIConfigInput): AIClientConfig {
  const baseUrl = validateBaseUrlInput(input.baseUrl);
  if (!baseUrl.ok) throw new Error(baseUrl.error);
  const model = validateModelInput(input.model);
  if (!model.ok) throw new Error(model.error);

  let apiKey: string;
  const incomingKey = typeof input.apiKey === "string" ? input.apiKey : "";
  if (incomingKey.trim()) {
    const keyResult = validateApiKeyInput(incomingKey);
    if (!keyResult.ok) throw new Error(keyResult.error);
    apiKey = keyResult.value;
  } else {
    const existing = readAIConfig();
    if (!existing) throw new Error(MISSING_API_KEY_MESSAGE);
    apiKey = existing.apiKey;
  }

  const config: AIClientConfig = {
    apiKey,
    baseUrl: baseUrl.value,
    model: model.value,
    provider: presetIdForBaseUrl(baseUrl.value),
  };

  const storage = getBrowserStorage();
  if (!storage) throw new Error(STORAGE_UNAVAILABLE_MESSAGE);
  try {
    storage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    throw new Error(STORAGE_SAVE_FAILED_MESSAGE);
  }
  return config;
}

/** 清除当前浏览器保存的 AI 配置与 API Key；SSR 时无操作。 */
export function clearAIConfig(): void {
  if (typeof window === "undefined") return;
  const storage = getBrowserStorage();
  if (!storage) throw new Error(STORAGE_UNAVAILABLE_MESSAGE);
  try {
    storage.removeItem(AI_CONFIG_STORAGE_KEY);
  } catch {
    throw new Error(STORAGE_CLEAR_FAILED_MESSAGE);
  }
}

/** 检测可用模型时的默认超时（毫秒）。 */
const AI_MODELS_TIMEOUT_MS = 15_000;
/** 调用方显式传入超时时的上限（毫秒），避免请求无限挂起。 */
const AI_MODELS_MAX_TIMEOUT_MS = 120_000;
/** 单次最多返回的模型数量，避免超长列表拖慢设置页。 */
const AI_MODELS_MAX_COUNT = 300;

export type FetchAvailableModelsInput = {
  /** 设置页当前填写的 Base URL；沿用保存配置时的校验与规范化规则。 */
  baseUrl: string;
  /** 当前填写的或已保存的 API Key；为空时直接报错，不会隐式读取本地存储。 */
  apiKey?: string | null;
  /** 仅供测试或特殊场景注入短超时；默认 15 秒，上限 120 秒。 */
  timeoutMs?: number;
};

export type AvailableModelsResult = {
  /** 去重、排序并截断后的模型 ID；最多 300 个。 */
  models: string[];
  /** 去重后服务商返回的模型总数（可能大于 models.length）。 */
  total: number;
  /** 是否因数量上限而截断。 */
  truncated: boolean;
};

const MISSING_MODELS_API_KEY_MESSAGE = "请先填写 API Key，再检测可用模型。";
const MODELS_TIMEOUT_MESSAGE =
  "检测模型列表超时：服务商没有及时响应，请检查网络后重试，或继续手动填写模型名称。";
const MODELS_NETWORK_MESSAGE =
  "无法连接模型列表接口：请检查网络或 Base URL；浏览器跨域（CORS）限制也可能导致请求失败，可继续手动填写模型名称。";
const MODELS_UNPARSABLE_MESSAGE =
  "服务商返回的模型列表无法解析：响应不是有效的 JSON，可能不支持 /models 接口，请继续手动填写模型名称。";
const MODELS_UNKNOWN_SHAPE_MESSAGE =
  "服务商返回的模型列表格式无法识别，可能不支持 OpenAI 兼容的 /models 接口，请继续手动填写模型名称。";
const MODELS_EMPTY_MESSAGE = "服务商没有返回任何可用模型，请继续手动填写模型名称。";

/** 把 HTTP 状态码映射为可直接展示的中文提示；不回传上游响应正文。 */
function availableModelsHttpErrorMessage(status: number): string {
  if (status === 401 || status === 403) {
    return `API Key 无效或没有权限（HTTP ${status}）：请检查 API Key 与 Base URL 是否匹配，或继续手动填写模型名称。`;
  }
  if (status === 404) {
    return "服务商未提供模型列表接口（HTTP 404）：该服务可能不支持 /models，请继续手动填写模型名称。";
  }
  if (status === 429) {
    return "检测模型列表失败：请求过于频繁（HTTP 429），请稍后重试，或继续手动填写模型名称。";
  }
  return `检测模型列表失败：服务商返回 HTTP ${status}，请稍后重试，或继续手动填写模型名称。`;
}

/**
 * 兼容常见的模型列表响应形态：OpenAI 的 { data: [{ id }] }、直接返回数组、
 * 直接返回单个模型对象，以及 data 本身是对象的情况。无法识别时返回 null。
 */
function extractAvailableModelItems(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return null;
  const record = payload as { data?: unknown; id?: unknown };
  if (Array.isArray(record.data)) return record.data;
  if (typeof record.id === "string") return [payload];
  if (record.data && typeof record.data === "object") return [record.data];
  return null;
}

/** 从字符串或 { id } 条目中取出模型 ID；空值和非字符串 id 会被忽略。 */
function readModelId(item: unknown): string | null {
  if (typeof item === "string") return item.trim() || null;
  if (!item || typeof item !== "object") return null;
  const id = (item as { id?: unknown }).id;
  if (typeof id !== "string") return null;
  return id.trim() || null;
}

/**
 * 检测服务商的可用模型列表：GET {baseUrl}/models（OpenAI 兼容）。
 *
 * 只做一次只读请求，不读写 localStorage、不修改任何配置；API Key 只放在
 * Authorization 请求头中，不打印、不回显、不写入错误信息。失败时抛出可直接展示的中文错误，
 * 区分无效 Key/无权限、不支持 /models、其他 HTTP 错误、超时与网络/CORS 问题。
 */
export async function fetchAvailableModels(
  input: FetchAvailableModelsInput,
): Promise<AvailableModelsResult> {
  const baseUrl = validateBaseUrlInput(input.baseUrl);
  if (!baseUrl.ok) throw new Error(baseUrl.error);

  const rawKey = typeof input.apiKey === "string" ? input.apiKey : "";
  if (!rawKey.trim()) throw new Error(MISSING_MODELS_API_KEY_MESSAGE);
  const keyResult = validateApiKeyInput(rawKey);
  if (!keyResult.ok) throw new Error(keyResult.error);

  const requestedTimeout = typeof input.timeoutMs === "number" ? input.timeoutMs : Number.NaN;
  const timeoutMs =
    Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? Math.min(requestedTimeout, AI_MODELS_MAX_TIMEOUT_MS)
      : AI_MODELS_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(`${baseUrl.value}/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${keyResult.value}`,
          Accept: "application/json",
        },
        signal: controller.signal,
        cache: "no-store",
      });
    } catch {
      if (controller.signal.aborted) throw new Error(MODELS_TIMEOUT_MESSAGE);
      throw new Error(MODELS_NETWORK_MESSAGE);
    }

    if (!response.ok) throw new Error(availableModelsHttpErrorMessage(response.status));

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (controller.signal.aborted) throw new Error(MODELS_TIMEOUT_MESSAGE);
      throw new Error(MODELS_UNPARSABLE_MESSAGE);
    }

    const items = extractAvailableModelItems(payload);
    if (!items) throw new Error(MODELS_UNKNOWN_SHAPE_MESSAGE);

    const uniqueIds = Array.from(
      new Set(items.map(readModelId).filter((id): id is string => Boolean(id))),
    ).sort();
    if (uniqueIds.length === 0) throw new Error(MODELS_EMPTY_MESSAGE);

    return {
      models: uniqueIds.slice(0, AI_MODELS_MAX_COUNT),
      total: uniqueIds.length,
      truncated: uniqueIds.length > AI_MODELS_MAX_COUNT,
    };
  } finally {
    clearTimeout(timer);
  }
}

type SpeakingQuestionRow = {
  id: string;
  category: string;
  question: string;
  question_zh: string | null;
  prompts: unknown;
  reference_answer: string;
};

const SPEAKING_ATTEMPT_COLUMNS =
  "id,question_id,question_snapshot,question_category,reference_snapshot,answer_text,feedback,created_at";

export type SpeakingFeedbackResult = {
  attempt: SpeakingAttempt;
  feedback: SpeakingFeedback;
  mock: boolean;
};

/**
 * 浏览器版口语反馈请求（替代已删除的 POST /api/ai/speaking）。
 *
 * 与旧服务端路由保持一致：校验输入 → 读取浏览器保存的 AI 配置 → 校验登录 →
 * 读取口语题 → 用 OpenAI 兼容配置调用 getSpeakingFeedback → 把题目/范文/回答/反馈
 * 写入 speaking_attempts（浏览器 Supabase 客户端，受 RLS 与登录用户约束）。
 * 失败时抛出可直接展示的中文错误，不记录或返回 API Key。
 */
export async function requestSpeakingFeedback(
  questionId: string,
  answerInput: string,
): Promise<SpeakingFeedbackResult> {
  const id = typeof questionId === "string" ? questionId.trim() : "";
  if (!id) throw new Error("缺少口语题目。");
  const answer = typeof answerInput === "string" ? answerInput.trim() : "";
  if (answer.length < 20) throw new Error("请至少写 20 个字符的英文回答，再交给 AI 反馈。");
  if (answer.length > 6000) throw new Error("回答过长，请控制在 6000 字符以内。");

  const config = readAIConfig();
  if (!config) throw new AIServiceError(AI_CLIENT_NOT_CONFIGURED_MESSAGE, 503);

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("请先登录后再提交练习。");

  const { data: questionData, error: questionError } = await supabase
    .from("speaking_questions")
    .select("id,category,question,question_zh,prompts,reference_answer")
    .eq("id", id)
    .maybeSingle();
  if (questionError) throw new Error("读取口语题目失败，请稍后重试。");
  const question = (questionData ?? null) as SpeakingQuestionRow | null;
  if (!question) throw new Error("没有找到这道口语题。");

  const prompts = Array.isArray(question.prompts)
    ? question.prompts.filter((item): item is string => typeof item === "string")
    : [];
  const feedback = await getSpeakingFeedback(
    {
      question: question.question,
      questionZh: question.question_zh || "",
      prompts,
      referenceAnswer: question.reference_answer,
      answer,
    },
    { apiKey: config.apiKey, baseUrl: config.baseUrl, model: config.model },
  );

  const { data: attemptData, error: insertError } = await supabase
    .from("speaking_attempts")
    .insert({
      user_id: user.id,
      question_id: question.id,
      question_snapshot: question.question,
      question_category: question.category,
      reference_snapshot: question.reference_answer,
      answer_text: answer,
      feedback,
    })
    .select(SPEAKING_ATTEMPT_COLUMNS)
    .single();
  if (insertError || !attemptData) {
    throw new Error("保存反馈时遇到问题，请稍后重试。你的回答仍保留在页面上。");
  }

  return { attempt: attemptData as SpeakingAttempt, feedback, mock: false };
}
