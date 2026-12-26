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
