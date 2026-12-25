import type { Metadata } from "next";
import LoginForm from "./LoginForm";
import { readyPublicSupabaseEnv } from "@/lib/supabase/env";

export const metadata: Metadata = { title: "登录" };
export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string; next?: string }>;
}) {
  const sp = await searchParams;
  const configured = Boolean(readyPublicSupabaseEnv());
  const rawNext = sp.next || "";
  const nextPath = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/dashboard";

  return (
    <main className="login-shell">
      <div className="login-glow login-glow-one" aria-hidden="true" />
      <div className="login-glow login-glow-two" aria-hidden="true" />

      <section className="login-story">
        <div className="login-brand">
          <span className="brand-mark" aria-hidden="true">
            研
          </span>
          <div>
            <p className="brand-title">医研手记</p>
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
        <LoginForm configured={configured} nextPath={nextPath} setupRequested={sp.setup === "1"} />
        <p className="login-legal">仅用于个人学习 · 教材与学习记录不公开传播</p>
      </section>
    </main>
  );
}
