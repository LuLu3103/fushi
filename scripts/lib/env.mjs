import { createClient } from "@supabase/supabase-js";

export function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value || /YOUR_|YOUR_PROJECT_REF|YOUR_DB_PASSWORD/.test(value)) {
    throw new Error(`缺少有效的环境变量 ${name}。请复制 .env.example 为 .env.local 并填写后再执行。`);
  }
  return value;
}

export function makeAdminClient() {
  return createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function chunk(array, size) {
  const chunks = [];
  for (let i = 0; i < array.length; i += size) chunks.push(array.slice(i, i + size));
  return chunks;
}

export function asDbError(error, context) {
  if (!error) return null;
  return new Error(`${context}：${error.message || JSON.stringify(error)}`);
}
