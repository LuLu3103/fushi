import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getServiceRoleKey } from "@/lib/supabase/env";
import { encryptApiKey } from "@/lib/ai-key-crypto";
import {
  AI_KEY_COOKIE_MAX_AGE,
  AI_KEY_COOKIE_NAME,
  getServerAIOverride,
  resolveAIKey,
} from "@/lib/ai-key";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };
const INVALID_KEY_MESSAGE = "请输入有效的 DeepSeek API Key：长度 8–300 个字符，且不能包含空格或换行。";
const UNAVAILABLE_MESSAGE =
  "无法保存 DeepSeek API Key：服务端尚未配置加密密钥 SUPABASE_SERVICE_ROLE_KEY，请先在服务端环境变量中配置后再试。";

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
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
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

export async function GET() {
  try {
    if (!(await isAuthenticated())) {
      return json({ error: "请先登录后再查看 AI 配置。" }, 401);
    }
    const { source } = await resolveAIKey();
    return json({ configured: source !== "none", source });
  } catch (error) {
    console.error("[api/settings/ai-key:GET]", error instanceof Error ? error.message : "unknown error");
    return json({ error: "读取 DeepSeek 配置状态失败，请稍后重试。" }, 500);
  }
}

export async function POST(request: Request) {
  try {
    if (!(await isAuthenticated())) {
      return json({ error: "请先登录后再保存 API Key。" }, 401);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "请求格式不正确，请提交 JSON。" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: INVALID_KEY_MESSAGE }, 400);
    }
    const apiKey = (body as { apiKey?: unknown }).apiKey;
    if (
      typeof apiKey !== "string" ||
      apiKey.length < 8 ||
      apiKey.length > 300 ||
      /\s/.test(apiKey)
    ) {
      return json({ error: INVALID_KEY_MESSAGE }, 400);
    }

    let secret: string;
    try {
      secret = getServiceRoleKey();
    } catch {
      return json({ error: UNAVAILABLE_MESSAGE }, 503);
    }

    let encrypted: string;
    try {
      encrypted = encryptApiKey(apiKey, secret);
    } catch (error) {
      console.error(
        "[api/settings/ai-key:POST] encrypt failed",
        error instanceof Error ? error.message : "unknown error",
      );
      return json({ error: "API Key 加密失败，请稍后重试。" }, 500);
    }

    const source = getServerAIOverride()?.source ?? "cookie";
    const response = json({ configured: true, source });
    response.cookies.set(
      AI_KEY_COOKIE_NAME,
      encrypted,
      cookieOptions(request, AI_KEY_COOKIE_MAX_AGE),
    );
    return response;
  } catch (error) {
    console.error("[api/settings/ai-key:POST]", error instanceof Error ? error.message : "unknown error");
    return json({ error: "保存 DeepSeek API Key 失败，请稍后重试。" }, 500);
  }
}

export async function DELETE(request: Request) {
  try {
    if (!(await isAuthenticated())) {
      return json({ error: "请先登录后再清除 API Key。" }, 401);
    }
    const source = getServerAIOverride()?.source ?? "none";
    const response = json({ configured: source !== "none", source });
    response.cookies.set(AI_KEY_COOKIE_NAME, "", {
      ...cookieOptions(request, 0),
      expires: new Date(0),
    });
    return response;
  } catch (error) {
    console.error("[api/settings/ai-key:DELETE]", error instanceof Error ? error.message : "unknown error");
    return json({ error: "清除 DeepSeek API Key 失败，请稍后重试。" }, 500);
  }
}
