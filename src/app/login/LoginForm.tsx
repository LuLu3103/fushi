"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, KeyRound, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Spinner } from "@/components/ui";

const DEFAULT_NEXT_PATH = "/dashboard";

/**
 * 登录后的回跳地址只允许站内绝对路径：以单个 "/" 开头、不以 "//" 开头，
 * 且不含反斜杠或控制字符（避免被浏览器归一化成外部地址）。其余情况回到首页。
 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return DEFAULT_NEXT_PATH;
  if (raw.includes("\\") || /[\u0000-\u001f\u007f]/.test(raw)) return DEFAULT_NEXT_PATH;
  // 登录页自身不作为回跳目标，避免登录成功后停在原地。
  if (raw === "/login" || raw.startsWith("/login?") || raw.startsWith("/login/") || raw.startsWith("/login#")) {
    return DEFAULT_NEXT_PATH;
  }
  return raw;
}

export default function LoginForm({
  configured,
  nextPath,
  setupRequested,
}: {
  configured: boolean;
  nextPath: string;
  setupRequested: boolean;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !configured) return;
    setError("");
    if (!email.trim() || !password) {
      setError("请填写邮箱和密码。");
      return;
    }
    setBusy(true);
    try {
      const supabase = createClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (signInError) {
        const msg = signInError.message.toLowerCase();
        if (msg.includes("invalid login")) setError("邮箱或密码不正确，请再检查一次。");
        else if (msg.includes("email not confirmed")) setError("邮箱尚未完成验证，请先在 Supabase 控制台确认该账号。");
        else if (msg.includes("rate limit") || msg.includes("too many")) setError("尝试次数有点多，请稍等一会儿再试。");
        else setError("暂时无法登录，请检查网络或 Supabase 配置后重试。");
        setBusy(false);
        return;
      }
      // 静态站点没有服务端会话：登录后由受限外壳在浏览器端校验会话，这里只做站内跳转。
      router.replace(sanitizeNextPath(nextPath));
    } catch {
      setError("登录请求没有发出。请检查网络，以及站点的 Supabase 配置后重试。");
      setBusy(false);
    }
  }

  if (!configured) {
    return (
      <div className="login-card animate-enter">
        <div className="login-card-icon">
          <KeyRound size={22} />
        </div>
        <p className="login-card-kicker">FIRST THINGS FIRST</p>
        <h2>先完成环境配置</h2>
        <p className="login-card-desc">
          {setupRequested ? "系统还没有检测到 Supabase 配置，所以暂时不能登录。" : "登录需要连接你的 Supabase study-project。"}
          本地开发时，在项目根目录把 <code>.env.example</code> 复制为 <code>.env.local</code>，填入下方变量后重启开发服务；GitHub
          Pages 部署时，在仓库 Settings → Secrets and variables → Actions → Variables 中配置同名变量，再重新运行部署工作流。
        </p>
        <div className="setup-code" aria-label="需要配置的环境变量">
          <span>NEXT_PUBLIC_SUPABASE_URL</span>
          <span>NEXT_PUBLIC_SUPABASE_ANON_KEY</span>
        </div>
        <div className="login-setup-steps">
          <p><b>1</b> 按 README 创建数据库表并导入内容</p>
          <p><b>2</b> 在 Supabase 控制台为自己创建一个邮箱/密码账号</p>
          <p><b>3</b> 回到这里，用同一个账号登录</p>
        </div>
        <p className="login-note">
          静态站点在构建时读取 NEXT_PUBLIC_* 变量，修改配置后需要重新构建发布；这些公开变量会写入静态产物，切勿填入 SERVICE ROLE 等密钥。AI
          服务是可选配置，登录后可在“设置”页选择服务商并填写自己的 API Key，无需写入环境变量。
        </p>
      </div>
    );
  }

  return (
    <div className="login-card animate-enter">
      <div className="login-card-icon">
        <LockKeyhole size={21} />
      </div>
      <p className="login-card-kicker">WELCOME BACK</p>
      <h2>回到你的学习空间</h2>
      <p className="login-card-desc">今天也只向前一小步。四个模块各自生长，不必样样满分。</p>

      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label className="label" htmlFor="login-email">
            邮箱
          </label>
          <div className="login-input-wrap">
            <Mail size={16} aria-hidden="true" />
            <input
              id="login-email"
              className="input login-input"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={busy}
              required
            />
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="login-password">
            密码
          </label>
          <div className="login-input-wrap">
            <LockKeyhole size={16} aria-hidden="true" />
            <input
              id="login-password"
              className="input login-input login-password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="输入你的登录密码"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
              required
            />
            <button
              type="button"
              className="login-eye"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
              tabIndex={-1}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        {error ? (
          <div className="notice notice-error" role="alert" style={{ marginBottom: 14 }}>
            {error}
          </div>
        ) : null}

        <button type="submit" className="btn btn-primary btn-lg login-submit" disabled={busy || !configured}>
          {busy ? (
            <>
              <Spinner /> 正在进入你的空间…
            </>
          ) : (
            <>
              进入学习空间 <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>

      <div className="login-trust">
        <ShieldCheck size={14} />
        <span>个人使用，不开放注册。账号请在 Supabase 控制台创建。</span>
      </div>
      <p className="login-note">若忘记密码，可在 Supabase 的 Authentication → Users 中重置该账号。</p>
    </div>
  );
}
