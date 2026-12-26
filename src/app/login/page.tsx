import type { Metadata } from "next";
import { Suspense } from "react";
import LoginView from "./LoginView";

export const metadata: Metadata = { title: "登录" };

function LoginFallback() {
  return (
    <main
      role="status"
      aria-live="polite"
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        padding: 24,
        background: "var(--color-paper, #f5f7fc)",
        color: "var(--color-ink-soft, #4c5d78)",
        fontSize: 13,
      }}
    >
      <span className="spinner spinner-dark" aria-hidden="true" />
      正在准备登录页…
    </main>
  );
}

export default function LoginPage() {
  // useSearchParams 在静态导出/预渲染时必须位于 Suspense 边界内。
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginView />
    </Suspense>
  );
}
