"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";
import AppShell from "@/components/AppShell";
import { createClient } from "@/lib/supabase/client";
import { readyPublicSupabaseEnv } from "@/lib/supabase/env";

type AuthPhase = "checking" | "redirecting" | "ready";

const DEFAULT_EMAIL = "个人学习者";

function buildLoginTarget(pathname: string, search: string): string {
  const nextPath = `${pathname || "/"}${search}`;
  // 只把站内路径交给登录页做回跳；登录页自身不作为回跳目标，避免循环。
  if (!nextPath.startsWith("/") || nextPath.startsWith("//")) return "/login";
  if (pathname === "/login" || pathname.startsWith("/login/")) return "/login";
  return `/login?next=${encodeURIComponent(nextPath)}`;
}

/**
 * 静态站点的浏览器端受限外壳。
 *
 * - 用浏览器端的 Supabase 客户端 getUser() 向 Auth 服务校验当前会话；
 * - 未配置公开 env → /login?setup=1；未登录 → /login?next=<当前站内路径>；
 * - 订阅 auth 状态变化：退出/会话失效时回登录页，登录或 token 刷新后重新校验；
 * - 所有异步回调都用 cancelled / redirecting 防止卸载后 setState 或重复跳转。
 *
 * 这不是安全边界：真正的数据访问限制仍由 Supabase RLS 保证。
 */
export default function AuthGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const [phase, setPhase] = useState<AuthPhase>("checking");
  const [userEmail, setUserEmail] = useState(DEFAULT_EMAIL);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    let cancelled = false;
    let redirecting = false;
    let verifying: Promise<void> | null = null;
    let recheckRequested = false;

    const go = (target: string) => {
      if (cancelled || redirecting) return;
      redirecting = true;
      setPhase("redirecting");
      router.replace(target);
    };

    let created: ReturnType<typeof createClient> | null = null;
    if (readyPublicSupabaseEnv()) {
      try {
        created = createClient();
      } catch {
        created = null;
      }
    }
    if (!created) {
      go("/login?setup=1");
      return;
    }
    const supabase = created;

    const verify = async () => {
      try {
        // getUser 会向 Supabase Auth 校验当前会话，而不是只相信本地存储。
        const {
          data: { user },
          error,
        } = await supabase.auth.getUser();
        if (cancelled || redirecting) return;
        if (error || !user) {
          go(buildLoginTarget(pathnameRef.current, window.location.search));
          return;
        }
        setUserEmail(user.email || DEFAULT_EMAIL);
        setPhase("ready");
      } catch {
        if (cancelled || redirecting) return;
        go(buildLoginTarget(pathnameRef.current, window.location.search));
      }
    };

    // 同一时刻只跑一次 getUser；期间再收到 auth 事件，只排队一次复查。
    const requestVerify = (): void => {
      if (cancelled || redirecting) return;
      if (verifying) {
        recheckRequested = true;
        return;
      }
      verifying = verify().finally(() => {
        verifying = null;
        if (recheckRequested && !cancelled && !redirecting) {
          recheckRequested = false;
          requestVerify();
        }
      });
    };

    void requestVerify();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event: string) => {
      if (cancelled || redirecting) return;
      if (event === "SIGNED_OUT") {
        // 用户主动退出（AppShell）或会话失效：回到登录页，不带回跳。
        setUserEmail(DEFAULT_EMAIL);
        go("/login");
        return;
      }
      if (
        event === "SIGNED_IN" ||
        event === "USER_UPDATED" ||
        event === "TOKEN_REFRESHED" ||
        event === "INITIAL_SESSION"
      ) {
        // 不在 onAuthStateChange 回调里直接 await Supabase 方法（避免 auth 锁重入），
        // 放到下一个宏任务里再走一次 getUser 校验。
        window.setTimeout(() => {
          if (!cancelled) requestVerify();
        }, 0);
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [router]);

  if (phase !== "ready") {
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
          gap: 14,
          padding: 24,
          background: "var(--color-paper, #f5f7fc)",
          color: "var(--color-ink-soft, #4c5d78)",
          textAlign: "center",
        }}
      >
        <BrandMark />
        <p style={{ margin: 0, fontSize: 13, letterSpacing: "0.04em", lineHeight: 1.7 }}>
          {phase === "checking" ? "正在确认登录状态…" : "正在前往登录页…"}
        </p>
        <span className="spinner spinner-dark" aria-hidden="true" />
      </main>
    );
  }

  return <AppShell userEmail={userEmail}>{children}</AppShell>;
}
