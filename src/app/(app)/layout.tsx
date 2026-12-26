import type { ReactNode } from "react";
import AuthGate from "@/components/AuthGate";

/**
 * 静态导出后没有服务端会话：受限外壳改由浏览器端 AuthGate 校验。
 * 未配置公开 Supabase 环境变量时去登录页的配置提示，未登录时去登录页；
 * 数据权限仍由 Supabase RLS 保证。
 */
export default function ProtectedLayout({ children }: { children: ReactNode }) {
  return <AuthGate>{children}</AuthGate>;
}
