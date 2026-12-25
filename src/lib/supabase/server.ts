import { createServerClient } from "@supabase/ssr";
import { createClient as createAdminBaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getPublicSupabaseEnv, getServiceRoleKey, readyPublicSupabaseEnv } from "./env";

export async function createClient() {
  const cookieStore = await cookies();
  const { url, anonKey } = getPublicSupabaseEnv();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server Components 不能写 cookie；中间件会负责刷新会话。
        }
      },
    },
  });
}

/** 仅可在服务端使用。用于 PDF 签名链接等经权限校验后的管理操作。 */
export function createAdminClient() {
  if (!readyPublicSupabaseEnv()) throw new Error("Supabase 公共环境变量尚未配置。");
  const { url } = getPublicSupabaseEnv();
  return createAdminBaseClient(url, getServiceRoleKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
