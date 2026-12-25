export type PublicSupabaseEnv = {
  url: string;
  anonKey: string;
};

export function readyPublicSupabaseEnv(): PublicSupabaseEnv | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey || url.includes("YOUR_PROJECT_REF") || anonKey.includes("YOUR_ANON")) return null;
  return { url, anonKey };
}

export function getPublicSupabaseEnv(): PublicSupabaseEnv {
  const env = readyPublicSupabaseEnv();
  if (!env) {
    throw new Error("Supabase 尚未配置：请复制 .env.example 为 .env.local 并填写 NEXT_PUBLIC_SUPABASE_URL 与 NEXT_PUBLIC_SUPABASE_ANON_KEY。");
  }
  return env;
}

export function getServiceRoleKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key || key.includes("YOUR_SERVICE_ROLE")) {
    throw new Error("缺少 SUPABASE_SERVICE_ROLE_KEY。请只在服务端环境变量中配置，不要加 NEXT_PUBLIC_ 前缀。");
  }
  return key;
}
