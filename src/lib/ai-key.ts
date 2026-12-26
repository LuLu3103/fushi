import "server-only";
import { cookies } from "next/headers";
import { decryptApiKey, decryptAICookiePayload, encryptAICookiePayload } from "./ai-key-crypto";
import { getServiceRoleKey } from "./supabase/env";
import {
  parseAIConfigValue,
  resolveAIConfigFromEnv,
  resolveAIConfigFromSources,
  serializeAIConfigValue,
  type AIConfigSource,
  type AIConfigValues,
  type ResolvedAIConfig,
} from "./ai-config";

export const AI_KEY_COOKIE_NAME = "study_ai_key";
export const AI_CONFIG_COOKIE_NAME = "study_ai_config";
export const AI_KEY_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export type AIKeySource = AIConfigSource;
export type ResolvedAIKey = { key: string | null; source: AIKeySource };
export type ServerAIOverride = { key: string | null; source: "mock" | "env" };
export type AICookieState = { key: string | null; config: AIConfigValues | null };
export type AIStatus = ResolvedAIConfig & { hasSavedKey: boolean };

/**
 * 不读取 cookie 的高优先级来源：演示模式 → 服务端环境变量。
 * 兼容保留给旧调用方；需要 baseUrl/model 时请使用 resolveAIConfig()。
 */
export function getServerAIOverride(): ServerAIOverride | null {
  const resolved = resolveAIConfigFromEnv(process.env);
  if (resolved.source === "mock" || resolved.source === "env") {
    return { key: resolved.key, source: resolved.source };
  }
  return null;
}

/** 将 {baseUrl, model} 加密为可写入 study_ai_config cookie 的不透明字符串（不含 Key）。 */
export function encryptAIConfigCookie(config: AIConfigValues, secret?: string): string {
  return encryptAICookiePayload(serializeAIConfigValue(config), "config", secret);
}

/**
 * 读取并解密当前浏览器保存的 AI cookie（不应用 env/mock 优先级）。
 * 密文缺失、损坏、服务端密钥缺失或已轮换时按“未保存”处理，不抛出，也不泄露密文或内部错误。
 */
export async function readAICookieState(secret?: string): Promise<AICookieState> {
  const cookieStore = await cookies();
  const encryptedKey = cookieStore.get(AI_KEY_COOKIE_NAME)?.value;
  const encryptedConfig = cookieStore.get(AI_CONFIG_COOKIE_NAME)?.value;
  if (!encryptedKey && !encryptedConfig) return { key: null, config: null };

  let resolvedSecret: string;
  if (secret) {
    resolvedSecret = secret;
  } else {
    try {
      resolvedSecret = getServiceRoleKey();
    } catch {
      return { key: null, config: null };
    }
  }

  let key: string | null = null;
  let config: AIConfigValues | null = null;

  if (encryptedKey) {
    try {
      // 旧版 study_ai_key cookie 沿用同一套派生参数，这里可继续解密。
      const decrypted = decryptApiKey(encryptedKey, resolvedSecret).trim();
      if (decrypted) key = decrypted;
    } catch {
      // cookie 损坏或服务端密钥轮换：按未保存处理。
    }
  }

  if (encryptedConfig) {
    try {
      config = parseAIConfigValue(
        decryptAICookiePayload(encryptedConfig, "config", resolvedSecret),
      );
    } catch {
      // 配置 cookie 损坏时回退 DeepSeek 默认服务商，不影响已保存的 Key。
    }
  }

  return { key, config };
}

/**
 * 解析当前 AI 请求应使用的完整配置。优先级固定为：
 * AI_MOCK_RESPONSES=true → 环境变量 Key（AI_API_KEY，兼容 DEEPSEEK_API_KEY）→ 当前浏览器加密 cookie → 未配置。
 *
 * Key 来自 cookie 时，baseUrl/model 只取用户保存在 study_ai_config cookie 中的配置
 * （缺省为 DeepSeek 默认值），不会被环境变量中的 DEEPSEEK_BASE_URL / DEEPSEEK_MODEL 覆盖。
 */
export async function resolveAIConfig(): Promise<ResolvedAIConfig> {
  const { key, config } = await readAICookieState();
  return resolveAIConfigFromSources({ env: process.env, cookieKey: key, cookieConfig: config });
}

/** 当前生效状态 + 当前浏览器是否保存了可解密的 Key cookie（供设置接口返回，不含 Key）。 */
export async function getAIStatus(): Promise<AIStatus> {
  const { key, config } = await readAICookieState();
  const resolved = resolveAIConfigFromSources({ env: process.env, cookieKey: key, cookieConfig: config });
  return { ...resolved, hasSavedKey: key !== null };
}

/** 兼容旧调用方：仅返回 Key 与来源。新代码请使用 resolveAIConfig() 获取 baseUrl/model。 */
export async function resolveAIKey(): Promise<ResolvedAIKey> {
  const { key, source } = await resolveAIConfig();
  return { key, source };
}
