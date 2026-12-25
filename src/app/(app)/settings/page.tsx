"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUpRight, Eye, EyeOff, KeyRound, Save, ShieldCheck, Trash2 } from "lucide-react";
import { notifyToast } from "@/components/ToastHost";
import { InlineError, LoadingBlock, Notice, PageHeader, Tag } from "@/components/ui";

type AISource = "mock" | "env" | "cookie" | "none";
type AIStatus = { configured: boolean; source: AISource };
type Feedback = { tone: "success" | "error"; text: string };

const SOURCE_META: Record<
  AISource,
  { label: string; tone: "green" | "amber" | "muted"; detail: string }
> = {
  env: {
    label: "环境变量",
    tone: "green",
    detail: "服务端已配置 DEEPSEEK_API_KEY，并优先于当前浏览器中保存的 Key。",
  },
  cookie: {
    label: "站内已保存",
    tone: "green",
    detail: "当前浏览器已保存加密 Key；下一次 AI 请求会由服务端解密并使用。",
  },
  mock: {
    label: "演示模式",
    tone: "amber",
    detail: "AI_MOCK_RESPONSES=true，当前返回演示反馈，不会调用 DeepSeek，也不需要 Key。",
  },
  none: {
    label: "未配置",
    tone: "muted",
    detail: "尚未检测到可用的 DeepSeek Key。请在下方填写，或由服务端配置 DEEPSEEK_API_KEY。",
  },
};

function isAISource(value: unknown): value is AISource {
  return value === "mock" || value === "env" || value === "cookie" || value === "none";
}

function parseStatus(payload: unknown): AIStatus | null {
  if (!payload || typeof payload !== "object") return null;
  const candidate = payload as { configured?: unknown; source?: unknown };
  if (typeof candidate.configured !== "boolean" || !isAISource(candidate.source)) return null;
  return { configured: candidate.configured, source: candidate.source };
}

function apiError(payload: unknown, fallback: string): string {
  if (payload && typeof payload === "object" && "error" in payload) {
    const message = (payload as { error?: unknown }).error;
    if (typeof message === "string" && message.trim()) return message;
  }
  return fallback;
}

async function fetchStatus(): Promise<AIStatus> {
  const response = await fetch("/api/settings/ai-key", { method: "GET", cache: "no-store" });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(apiError(payload, "读取 DeepSeek 配置状态失败，请稍后重试。"));
  const status = parseStatus(payload);
  if (!status) throw new Error("服务端返回的配置状态格式不正确。");
  return status;
}

export default function SettingsPage() {
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchStatus()
      .then((next) => {
        if (!active) return;
        setStatus(next);
        setLoadError("");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : "读取 DeepSeek 配置状态失败，请稍后重试。");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function refreshStatus(): Promise<boolean> {
    try {
      const next = await fetchStatus();
      setStatus(next);
      setLoadError("");
      return true;
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "读取 DeepSeek 配置状态失败，请稍后重试。");
      return false;
    }
  }

  async function retryLoad() {
    if (loading) return;
    setLoading(true);
    await refreshStatus();
    setLoading(false);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || clearing) return;
    setFeedback(null);
    if (!apiKey || apiKey.length < 8 || apiKey.length > 300 || /\s/.test(apiKey)) {
      const message = "请输入有效的 DeepSeek API Key：长度 8–300 个字符，且不能包含空格或换行。";
      setFeedback({ tone: "error", text: message });
      notifyToast(message, "error");
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/settings/ai-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiError(payload, "保存 DeepSeek API Key 失败，请稍后重试。"));
      const returnedStatus = parseStatus(payload);
      if (returnedStatus) setStatus(returnedStatus);
      setApiKey("");
      setShowKey(false);
      const refreshed = await refreshStatus();
      if (refreshed) {
        const message = "DeepSeek API Key 已加密保存到当前浏览器。";
        setFeedback({ tone: "success", text: message });
        notifyToast(message, "success");
      } else {
        const message = "DeepSeek API Key 已保存，但刷新配置状态失败，请点击“重新读取”。";
        setFeedback({ tone: "error", text: message });
        notifyToast(message, "info");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存 DeepSeek API Key 失败，请稍后重试。";
      setFeedback({ tone: "error", text: message });
      notifyToast(message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleClear() {
    if (saving || clearing) return;
    setFeedback(null);
    setClearing(true);
    try {
      const response = await fetch("/api/settings/ai-key", { method: "DELETE" });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiError(payload, "清除 DeepSeek API Key 失败，请稍后重试。"));
      const returnedStatus = parseStatus(payload);
      if (returnedStatus) setStatus(returnedStatus);
      setShowKey(false);
      const refreshed = await refreshStatus();
      if (refreshed) {
        const message = "已清除当前浏览器保存的 DeepSeek API Key。";
        setFeedback({ tone: "success", text: message });
        notifyToast(message, "success");
      } else {
        const message = "已清除保存的 Key，但刷新配置状态失败，请点击“重新读取”。";
        setFeedback({ tone: "error", text: message });
        notifyToast(message, "info");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "清除 DeepSeek API Key 失败，请稍后重试。";
      setFeedback({ tone: "error", text: message });
      notifyToast(message, "error");
    } finally {
      setClearing(false);
    }
  }

  const meta = status ? SOURCE_META[status.source] : null;
  const busy = saving || clearing;

  return (
    <div>
      <PageHeader
        kicker="SYSTEM · SETTINGS"
        title="设置"
        description="管理 DeepSeek API Key 的站内保存方式，查看当前生效的 AI 配置来源。"
        actions={
          <Link href="/speaking" className="btn btn-secondary">
            打开口语练习测试
            <ArrowUpRight size={15} />
          </Link>
        }
      />

      <div className="settings-layout">
        <section className="panel settings-card" aria-labelledby="settings-ai-title">
          <div className="settings-card-head">
            <div>
              <p className="section-eyebrow">DEEPSEEK · API KEY</p>
              <h2 id="settings-ai-title" className="section-title">
                AI 配置状态
              </h2>
              <p className="section-subtitle">
                Key 只会发送给本站服务端，用于代你调用 DeepSeek；已有内容不会在页面回显。
              </p>
            </div>
            {meta ? <Tag tone={meta.tone}>{meta.label}</Tag> : null}
          </div>

          {loading && !status ? (
            <LoadingBlock label="正在读取 DeepSeek 配置状态…" />
          ) : status && meta ? (
            <div className="settings-status" data-source={status.source} role="status" aria-live="polite">
              <span className="settings-status-icon" aria-hidden="true">
                <KeyRound size={18} strokeWidth={1.8} />
              </span>
              <div>
                <strong>当前生效：{meta.label}</strong>
                <p>{meta.detail}</p>
              </div>
            </div>
          ) : null}

          {loadError ? (
            <div className="settings-loaderror">
              <InlineError>{loadError}</InlineError>
              <button type="button" className="btn btn-secondary btn-sm" onClick={retryLoad} disabled={loading}>
                {loading ? "正在读取…" : "重新读取"}
              </button>
            </div>
          ) : null}

          <form className="settings-form" onSubmit={handleSave} noValidate>
            <div className="field">
              <label className="label" htmlFor="deepseek-api-key">
                DeepSeek API Key
              </label>
              <div className="settings-key-field">
                <input
                  id="deepseek-api-key"
                  name="deepseek-api-key"
                  className="input"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder="输入新的 API Key"
                  autoComplete="new-password"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={300}
                  disabled={busy}
                  aria-describedby="deepseek-api-key-hint"
                />
                <button
                  type="button"
                  className="settings-key-toggle"
                  onClick={() => setShowKey((visible) => !visible)}
                  aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                  aria-pressed={showKey}
                  disabled={busy}
                >
                  {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              <p className="hint" id="deepseek-api-key-hint">
                长度 8–300 个字符，不能包含空格或换行。保存后输入框会清空，已有 Key 不会显示。
              </p>
            </div>

            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={busy || loading}>
                <Save size={15} />
                {saving ? "正在加密保存…" : "保存到当前浏览器"}
              </button>
              <button type="button" className="btn btn-danger" onClick={handleClear} disabled={busy || loading}>
                <Trash2 size={15} />
                {clearing ? "正在清除…" : "清除已保存 Key"}
              </button>
            </div>
          </form>

          {feedback ? (
            <Notice tone={feedback.tone === "success" ? "success" : "error"} className="settings-feedback">
              {feedback.text}
            </Notice>
          ) : null}
        </section>

        <aside className="panel settings-security" aria-labelledby="settings-security-title">
          <p className="section-eyebrow">HOW IT STORES</p>
          <h2 id="settings-security-title" className="section-title">
            保存与安全说明
          </h2>
          <ul>
            <li>
              <ShieldCheck size={15} />
              <span>仅保存在当前浏览器的加密 HttpOnly cookie，不写入 Git 或数据库。</span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                服务端以 SUPABASE_SERVICE_ROLE_KEY 经 HKDF-SHA256 派生加密密钥，再用 AES-256-GCM
                加密；cookie 有效期为 30 天。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                服务端环境变量 DEEPSEEK_API_KEY 优先于站内保存的 Key；正式部署推荐也在 Vercel
                环境变量设置 DEEPSEEK_API_KEY。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                清除浏览器数据或更换浏览器后需重新填写；服务端 SUPABASE_SERVICE_ROLE_KEY
                变更后，已保存的 cookie 会失效。
              </span>
            </li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
