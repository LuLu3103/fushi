"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    // 静态导出没有服务端 redirect；router 会自动带上 next.config.ts 里的 basePath。
    router.replace("/dashboard");
  }, [router]);

  return (
    <main
      role="status"
      aria-live="polite"
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        padding: 24,
        background: "var(--color-paper, #f5f7fc)",
        color: "var(--color-ink-soft, #4c5d78)",
        fontSize: 13,
        textAlign: "center",
      }}
    >
      <span className="spinner spinner-dark" aria-hidden="true" />
      <p style={{ margin: 0 }}>正在前往今日首页…</p>
    </main>
  );
}
