"use client";

import { useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";
import { createClient } from "@/lib/supabase/client";
import { readyPublicSupabaseEnv } from "@/lib/supabase/env";
import AndroidDownloadLink from "@/components/AndroidDownloadLink";
import LoginForm, { sanitizeNextPath } from "./LoginForm";

/**
 * 登录页的浏览器端外壳：查询参数（setup / next）改由客户端读取，
 * 公开环境变量在构建时内联，未配置时不渲染可提交的登录表单。
 */
export default function LoginView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const configured = Boolean(readyPublicSupabaseEnv());
  const setupRequested = searchParams.get("setup") === "1";
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const leavingRef = useRef(false);

  // 已有登录会话时直接前往安全校验过的站内目标（默认 /dashboard）。
  // 这只是体验优化，真正的访问限制仍由受限外壳和 Supabase RLS 负责。
  useEffect(() => {
    if (!configured) return;
    let cancelled = false;
    let created: ReturnType<typeof createClient> | null = null;
    try {
      created = createClient();
    } catch {
      return;
    }
    if (!created) return;
    const supabase = created;

    void (async () => {
      try {
        const { data, error } = await supabase.auth.getUser();
        if (cancelled || leavingRef.current || error || !data.user) return;
        leavingRef.current = true;
        router.replace(nextPath);
      } catch {
        // 无法确认已有会话时留在登录页，用户仍可手动登录。
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [configured, nextPath, router]);

  return (
    <main className="login-shell">
      <div className="login-glow login-glow-one" aria-hidden="true" />
      <div className="login-glow login-glow-two" aria-hidden="true" />

      <section className="login-story">
        <div className="login-brand">
          <BrandMark />
          <div>
            <p className="brand-title">复试备考系统</p>
            <p className="brand-subtitle">ONCOLOGY · STUDY NOTES</p>
          </div>
        </div>

        <div className="login-copy">
          <p className="login-kicker">CLINICAL ONCOLOGY · INTERVIEW PREP</p>
          <h1>
            把知识，
            <br />
            读成自己的底气。
          </h1>
          <p className="login-lead">
            从《临床肿瘤学》出发，把教材、文献、口语与模拟面试，收进每一天清晰的小步里。
          </p>

          <div className="login-pillars">
            {[
              ["01", "教材精读", "四级结构、知识卡片与章节笔记"],
              ["02", "每日积累", "文献打卡与英语表达反馈"],
              ["03", "面试实战", "严格计时、三轮追问与复盘"],
            ].map(([num, title, text]) => (
              <div className="login-pillar" key={num}>
                <span>{num}</span>
                <div>
                  <strong>{title}</strong>
                  <small>{text}</small>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="login-motto">
          “不必准备好才开始，<br />
          开始了才会慢慢准备好。”
        </p>
      </section>

      <section className="login-side">
        <LoginForm configured={configured} nextPath={nextPath} setupRequested={setupRequested} />
        <AndroidDownloadLink />
        <p className="login-legal">仅用于个人学习 · 教材与学习记录不公开传播</p>
      </section>
    </main>
  );
}
