import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getServiceRoleKey } from "@/lib/supabase/env";
import { encryptApiKey } from "@/lib/ai-key-crypto";
import {
  AI_CONFIG_COOKIE_NAME,
  AI_KEY_COOKIE_MAX_AGE,
  AI_KEY_COOKIE_NAME,
  encryptAIConfigCookie,
  getAIStatus,
  readAICookieState,
  type AIStatus,
} from "@/lib/ai-key";
import {
  resolveAIConfigFromEnv,
  resolveAIConfigFromSources,
  validateApiKeyInput,
  validateBaseUrlInput,
  validateModelInput,
  type AIConfigValues,
} from "@/lib/ai-config";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };
const UNAVAILABLE_MESSAGE =
  "无法保存 AI 配置：服务端尚未配置加密密钥 SUPABASE_SERVICE_ROLE_KEY，请先在服务端环境变量中配置后再试。";
const NO_SAVED_KEY_MESSAGE = "当前浏览器还没有已保存的 API Key，请填写 API Key 后再保存。";

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE_HEADERS });
}

async function isAuthenticated(): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return Boolean(user);
}

function isHttpsRequest(request: Request): boolean {
  try {
    if (new URL(request.url).protocol === "https:") return true;
  } catch {
    // URL 无法解析时继续查看反向代理头。
  }
  const forwardedProto = request.headers.get("x-forwarded-proto");
  return forwardedProto?.split(",")[0]?.trim().toLowerCase() === "https";
}

function cookieOptions(request: Request, maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: isHttpsRequest(request),
    maxAge,
  };
}

/** 接口统一返回的状态；不含 Key 明文或密文。 */
function statusBody(status: AIStatus) {
  return {
    configured: status.source !== "none",
    source: status.source,
    baseUrl: status.baseUrl,
    model: status.model,
    hasSavedKey: status.hasSavedKey,
  };
}

export async function GET() {
  try {
    if (!(await isAuthenticated())) {
      return json({ error: "请先登录后再查看 AI 配置。" }, 401);
    }
    return json(statusBody(await getAIStatus()));
  } catch (error) {
    console.error("[api/settings/ai-key:GET]", error instanceof Error ? error.message : "unknown error");
    return json({ error: "读取 AI 配置状态失败，请稍后重试。" }, 500);
  }
}

export async function POST(request: Request) {
  try {
    if (!(await isAuthenticated())) {
      return json({ error: "请先登录后再保存 AI 配置。" }, 401);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "请求格式不正确，请提交 JSON。" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "请求格式不正确，请提交 JSON 对象。" }, 400);
    }
    const candidate = body as { apiKey?: unknown; baseUrl?: unknown; model?: unknown };

    const baseResult = validateBaseUrlInput(candidate.baseUrl);
    if (!baseResult.ok) return json({ error: baseResult.error }, 400);
    const modelResult = validateModelInput(candidate.model);
    if (!modelResult.ok) return json({ error: modelResult.error }, 400);

    // 省略、null 或纯空白 apiKey 视为“不修改 Key”；非空值必须严格符合校验。
    const keyOmitted =
      candidate.apiKey === undefined ||
      candidate.apiKey === null ||
      (typeof candidate.apiKey === "string" && candidate.apiKey.trim() === "");
    let newKey: string | null = null;
    if (!keyOmitted) {
      const keyResult = validateApiKeyInput(candidate.apiKey);
      if (!keyResult.ok) return json({ error: keyResult.error }, 400);
      newKey = keyResult.value;
    }

    let secret: string;
    try {
      secret = getServiceRoleKey();
    } catch {
      return json({ error: UNAVAILABLE_MESSAGE }, 503);
    }

    // 读取当前浏览器已有的加密 Key cookie；env 存在时也允许单独保存/更新站内配置。
    const existing = await readAICookieState(secret);
    if (!newKey && !existing.key) {
      return json({ error: NO_SAVED_KEY_MESSAGE }, 400);
    }

    const config: AIConfigValues = { baseUrl: baseResult.value, model: modelResult.value };
    let encryptedKey: string | null = null;
    let encryptedConfig: string;
    try {
      if (newKey) encryptedKey = encryptApiKey(newKey, secret);
      encryptedConfig = encryptAIConfigCookie(config, secret);
    } catch (error) {
      console.error(
        "[api/settings/ai-key:POST] encrypt failed",
        error instanceof Error ? error.message : "unknown error",
      );
      return json({ error: "AI 配置加密失败，请稍后重试。" }, 500);
    }

    const resolved = resolveAIConfigFromSources({
      env: process.env,
      cookieKey: newKey ?? existing.key,
      cookieConfig: config,
    });
    const response = json(statusBody({ ...resolved, hasSavedKey: true }));
    const options = cookieOptions(request, AI_KEY_COOKIE_MAX_AGE);
    // 只有提交了新 Key 才覆盖 study_ai_key；留空保存时原 Key cookie 保持不变。
    if (encryptedKey) response.cookies.set(AI_KEY_COOKIE_NAME, encryptedKey, options);
    response.cookies.set(AI_CONFIG_COOKIE_NAME, encryptedConfig, options);
    return response;
  } catch (error) {
    console.error("[api/settings/ai-key:POST]", error instanceof Error ? error.message : "unknown error");
    return json({ error: "保存 AI 配置失败，请稍后重试。" }, 500);
  }
}

export async function DELETE(request: Request) {
  try {
    if (!(await isAuthenticated())) {
      return json({ error: "请先登录后再清除 AI 配置。" }, 401);
    }
    const resolved = resolveAIConfigFromEnv(process.env);
    const response = json(statusBody({ ...resolved, hasSavedKey: false }));
    const expired = { ...cookieOptions(request, 0), expires: new Date(0) };
    response.cookies.set(AI_KEY_COOKIE_NAME, "", expired);
    response.cookies.set(AI_CONFIG_COOKIE_NAME, "", expired);
    return response;
  } catch (error) {
    console.error("[api/settings/ai-key:DELETE]", error instanceof Error ? error.message : "unknown error");
    return json({ error: "清除 AI 配置失败，请稍后重试。" }, 500);
  }
}
