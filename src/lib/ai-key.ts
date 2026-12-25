import "server-only";
import { cookies } from "next/headers";
import { decryptApiKey } from "./ai-key-crypto";
import { getServiceRoleKey } from "./supabase/env";

export const AI_KEY_COOKIE_NAME = "study_ai_key";
export const AI_KEY_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export type AIKeySource = "mock" | "env" | "cookie" | "none";
export type ResolvedAIKey = { key: string | null; source: AIKeySource };
export type ServerAIOverride = { key: string | null; source: "mock" | "env" };

/** 不读取 cookie 的高优先级来源：演示模式 → 服务端环境变量。 */
export function getServerAIOverride(): ServerAIOverride | null {
  if (process.env.AI_MOCK_RESPONSES === "true") return { key: null, source: "mock" };
  const envKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (envKey && !envKey.includes("YOUR_DEEPSEEK")) return { key: envKey, source: "env" };
  return null;
}

/**
 * 解析当前 AI 请求应使用的来源。优先级固定为：
 * AI_MOCK_RESPONSES=true → DEEPSEEK_API_KEY → 加密 cookie → none。
 */
export async function resolveAIKey(): Promise<ResolvedAIKey> {
  const override = getServerAIOverride();
  if (override) return override;

  const cookieStore = await cookies();
  const encrypted = cookieStore.get(AI_KEY_COOKIE_NAME)?.value;
  if (!encrypted) return { key: null, source: "none" };

  try {
    const key = decryptApiKey(encrypted, getServiceRoleKey());
    if (!key.trim()) return { key: null, source: "none" };
    return { key, source: "cookie" };
  } catch {
    // 加密密钥缺失/已轮换或 cookie 被篡改时按未配置处理，不泄露密文或内部错误。
    return { key: null, source: "none" };
  }
}
