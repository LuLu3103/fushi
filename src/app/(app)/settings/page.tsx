"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUpRight, Eye, EyeOff, KeyRound, Save, ShieldCheck, Trash2 } from "lucide-react";
import { notifyToast } from "@/components/ToastHost";
import { InlineError, LoadingBlock, Notice, PageHeader, Tag } from "@/components/ui";
import {
  AI_BASE_URL_MAX_LENGTH,
  AI_KEY_MAX_LENGTH,
  AI_MODEL_MAX_LENGTH,
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  presetIdForBaseUrl,
  validateApiKeyInput,
  validateBaseUrlInput,
  validateModelInput,
  type AIProviderPresetId,
} from "@/lib/ai-config";

type AISource = "mock" | "env" | "cookie" | "none";
type AIStatus = {
  configured: boolean;
  source: AISource;
  baseUrl: string;
  model: string;
  hasSavedKey: boolean;
};
type Feedback = { tone: "success" | "error"; text: string };

const SOURCE_META: Record<
  AISource,
  { label: string; tone: "green" | "amber" | "muted"; detail: string }
> = {
  env: {
    label: "环境变量",
    tone: "green",
    detail: "服务端已配置 AI_API_KEY（或兼容的 DEEPSEEK_API_KEY），优先于当前浏览器保存的配置。",
  },
  cookie: {
    label: "站内配置",
    tone: "green",
    detail: "当前使用当前浏览器保存的加密服务商配置；下一次 AI 请求会由服务端解密并使用。",
  },
  mock: {
    label: "演示模式",
    tone: "amber",
    detail: "AI_MOCK_RESPONSES=true，当前返回演示反馈，不会调用真实 AI，也不需要 Key。",
  },
  none: {
    label: "未配置",
    tone: "muted",
    detail: "尚未检测到可用的 AI 服务 Key。请在下方填写服务商配置，或由服务端配置 AI_API_KEY。",
  },
};

function isAISource(value: unknown): value is AISource {
  return value === "mock" || value === "env" || value === "cookie" || value === "none";
}

function parseStatus(payload: unknown): AIStatus | null {
  if (!payload || typeof payload !== "object") return null;
  const candidate = payload as {
    configured?: unknown;
    source?: unknown;
    baseUrl?: unknown;
    model?: unknown;
    hasSavedKey?: unknown;
  };
  if (
    typeof candidate.configured !== "boolean" ||
    !isAISource(candidate.source) ||
    typeof candidate.baseUrl !== "string" ||
    typeof candidate.model !== "string"
  ) {
    return null;
  }
  return {
    configured: candidate.configured,
    source: candidate.source,
    baseUrl: candidate.baseUrl,
    model: candidate.model,
    hasSavedKey: typeof candidate.hasSavedKey === "boolean" ? candidate.hasSavedKey : false,
  };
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
  if (!response.ok) throw new Error(apiError(payload, "读取 AI 配置状态失败，请稍后重试。"));
  const status = parseStatus(payload);
  if (!status) throw new Error("服务端返回的配置状态格式不正确。");
  return status;
}

export default function SettingsPage() {
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [provider, setProvider] = useState<AIProviderPresetId>("deepseek");
  const [baseUrl, setBaseUrl] = useState(DEFAULT_AI_BASE_URL);
  const [model, setModel] = useState(DEFAULT_AI_MODEL);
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
        setBaseUrl(next.baseUrl);
        setModel(next.model);
        setProvider(presetIdForBaseUrl(next.baseUrl));
        setLoadError("");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : "读取 AI 配置状态失败，请稍后重试。");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  /** 重新 GET 配置状态并同步表单为当前生效的 baseUrl/model。 */
  async function refreshStatus(): Promise<AIStatus | null> {
    try {
      const next = await fetchStatus();
      setStatus(next);
      setBaseUrl(next.baseUrl);
      setModel(next.model);
      setProvider(presetIdForBaseUrl(next.baseUrl));
      setLoadError("");
      return next;
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "读取 AI 配置状态失败，请稍后重试。");
      return null;
    }
  }

  async function retryLoad() {
    if (loading) return;
    setLoading(true);
    await refreshStatus();
    setLoading(false);
  }

  function handleProviderChange(value: string) {
    const id = value as AIProviderPresetId;
    setProvider(id);
    const preset = AI_PROVIDER_PRESETS.find((item) => item.id === id);
    // 自定义预设不改动当前地址与模型，方便在已有配置上继续编辑。
    if (preset && preset.id !== "custom") {
      setBaseUrl(preset.baseUrl);
      setModel(preset.model);
    }
  }

  function handleBaseUrlChange(value: string) {
    setBaseUrl(value);
    setProvider(presetIdForBaseUrl(value));
  }

  function showError(message: string) {
    setFeedback({ tone: "error", text: message });
    notifyToast(message, "error");
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || clearing) return;
    setFeedback(null);

    const baseResult = validateBaseUrlInput(baseUrl);
    if (!baseResult.ok) return showError(baseResult.error);
    const modelResult = validateModelInput(model);
    if (!modelResult.ok) return showError(modelResult.error);

    // 已保存过 Key 时，留空表示只更新 Base URL 与模型；首次保存必须填写 Key。
    const keyOmitted = apiKey.trim() === "";
    if (!keyOmitted) {
      const keyResult = validateApiKeyInput(apiKey);
      if (!keyResult.ok) return showError(keyResult.error);
    } else if (!status?.hasSavedKey) {
      return showError("请填写 API Key：长度 8–300 个字符，且不能包含空格或换行。");
    }

    setSaving(true);
    try {
      const requestBody: { apiKey?: string; baseUrl: string; model: string } = {
        baseUrl: baseResult.value,
        model: modelResult.value,
      };
      if (!keyOmitted) requestBody.apiKey = apiKey;
      const response = await fetch("/api/settings/ai-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiError(payload, "保存 AI 配置失败，请稍后重试。"));
      const returnedStatus = parseStatus(payload);
      if (returnedStatus) setStatus(returnedStatus);
      setApiKey("");
      setShowKey(false);
      const refreshed = await refreshStatus();
      if (refreshed) {
        const message =
          refreshed.source === "env"
            ? "站内 AI 配置已加密保存到当前浏览器；当前仍由服务端环境变量优先。"
            : refreshed.source === "mock"
              ? "站内 AI 配置已加密保存到当前浏览器；当前为演示模式，不会调用真实 AI。"
              : "AI 服务配置已保存到当前浏览器。";
        setFeedback({ tone: "success", text: message });
        notifyToast(message, "success");
      } else {
        const message = "AI 配置已保存，但刷新配置状态失败，请点击“重新读取”。";
        setFeedback({ tone: "error", text: message });
        notifyToast(message, "info");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存 AI 配置失败，请稍后重试。";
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
      if (!response.ok) throw new Error(apiError(payload, "清除 AI 配置失败，请稍后重试。"));
      const returnedStatus = parseStatus(payload);
      if (returnedStatus) setStatus(returnedStatus);
      setApiKey("");
      setShowKey(false);
      const refreshed = await refreshStatus();
      if (refreshed) {
        const message =
          refreshed.source === "env"
            ? "已清除当前浏览器保存的 AI 配置与 API Key；服务端环境变量仍然生效。"
            : refreshed.source === "mock"
              ? "已清除当前浏览器保存的 AI 配置与 API Key；当前为演示模式。"
              : "已清除当前浏览器保存的 AI 配置与 API Key。";
        setFeedback({ tone: "success", text: message });
        notifyToast(message, "success");
      } else {
        const message = "已清除当前浏览器保存的 AI 配置，但刷新配置状态失败，请点击“重新读取”。";
        setFeedback({ tone: "error", text: message });
        notifyToast(message, "info");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "清除 AI 配置失败，请稍后重试。";
      setFeedback({ tone: "error", text: message });
      notifyToast(message, "error");
    } finally {
      setClearing(false);
    }
  }

  const meta = status ? SOURCE_META[status.source] : null;
  const busy = saving || clearing;
  const hasSavedKey = Boolean(status?.hasSavedKey);

  return (
    <div>
      <PageHeader
        kicker="SYSTEM · SETTINGS"
        title="设置"
        description="配置 OpenAI 兼容的 AI 服务（DeepSeek、OpenAI、通义千问、智谱、Kimi、硅基流动或自定义），并查看当前生效的配置来源。"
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
              <p className="section-eyebrow">AI SERVICE · OPENAI COMPATIBLE</p>
              <h2 id="settings-ai-title" className="section-title">
                AI 服务配置（OpenAI 兼容接口）
              </h2>
              <p className="section-subtitle">
                选择服务商预设或自行填写 Base URL 与模型；预设只填充地址与模型名，实际可用模型以服务商为准。
                API Key 只提交给本站服务端，已有 Key 不会在页面回显。
              </p>
            </div>
            {meta ? <Tag tone={meta.tone}>{meta.label}</Tag> : null}
          </div>

          {loading && !status ? (
            <LoadingBlock label="正在读取 AI 配置状态…" />
          ) : status && meta ? (
            <div className="settings-status" data-source={status.source} role="status" aria-live="polite">
              <span className="settings-status-icon" aria-hidden="true">
                <KeyRound size={18} strokeWidth={1.8} />
              </span>
              <div>
                <strong>当前生效：{meta.label}</strong>
                <p>{meta.detail}</p>
                <p>
                  当前 Base URL：{status.baseUrl}；模型：{status.model}
                </p>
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
              <label className="label" htmlFor="ai-provider">
                服务商预设
              </label>
              <select
                id="ai-provider"
                name="ai-provider"
                className="select"
                value={provider}
                onChange={(event) => handleProviderChange(event.target.value)}
                disabled={busy || loading}
                aria-describedby="ai-provider-hint"
              >
                {AI_PROVIDER_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
              <p className="hint" id="ai-provider-hint">
                预设只填入 Base URL 与常用模型名，不会绑定或发送 Key；模型可能随服务商调整，请以服务商控制台或文档为准。
                选择“自定义”可填写任意 OpenAI 兼容接口。
              </p>
            </div>

            <div className="field">
              <label className="label" htmlFor="ai-base-url">
                Base URL
              </label>
              <input
                id="ai-base-url"
                name="ai-base-url"
                className="input"
                type="url"
                value={baseUrl}
                onChange={(event) => handleBaseUrlChange(event.target.value)}
                placeholder="https://api.deepseek.com 或 https://api.openai.com/v1"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={AI_BASE_URL_MAX_LENGTH}
                disabled={busy || loading}
                aria-describedby="ai-base-url-hint"
              />
              <p className="hint" id="ai-base-url-hint">
                需为 http/https 地址，可带端口与路径（如 /v1、/compatible-mode/v1）；应用会在其后追加
                /chat/completions，请不要填写完整接口地址、查询参数或锚点。本地服务可用 http://localhost:端口/v1。
              </p>
            </div>

            <div className="field">
              <label className="label" htmlFor="ai-model">
                模型
              </label>
              <input
                id="ai-model"
                name="ai-model"
                className="input"
                type="text"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="例如 deepseek-chat、gpt-4o-mini、qwen-plus"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={AI_MODEL_MAX_LENGTH}
                disabled={busy || loading}
                aria-describedby="ai-model-hint"
              />
              <p className="hint" id="ai-model-hint">
                长度 1–120 个字符，不能包含换行；具体模型 ID 以服务商文档或控制台为准。
              </p>
            </div>

            <div className="field">
              <label className="label" htmlFor="ai-api-key">
                API Key
              </label>
              <div className="settings-key-field">
                <input
                  id="ai-api-key"
                  name="ai-api-key"
                  className="input"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={hasSavedKey ? "留空保持不变，或输入新的 API Key" : "输入 API Key"}
                  autoComplete="new-password"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={AI_KEY_MAX_LENGTH}
                  disabled={busy || loading}
                  aria-describedby="ai-api-key-hint"
                />
                <button
                  type="button"
                  className="settings-key-toggle"
                  onClick={() => setShowKey((visible) => !visible)}
                  aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                  aria-pressed={showKey}
                  disabled={busy || loading}
                >
                  {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              <p className="hint" id="ai-api-key-hint">
                {hasSavedKey
                  ? "当前浏览器已保存 API Key，留空保持不变；填写新 Key 会覆盖旧 Key。"
                  : "长度 8–300 个字符，不能包含空格或换行。Key 只保存在当前浏览器的加密 HttpOnly cookie 中，不会在页面回显。"}
              </p>
            </div>

            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={busy || loading}>
                <Save size={15} />
                {saving ? "正在加密保存…" : "保存到当前浏览器"}
              </button>
              <button type="button" className="btn btn-danger" onClick={handleClear} disabled={busy || loading}>
                <Trash2 size={15} />
                {clearing ? "正在清除…" : "清除已保存配置"}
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
              <span>
                站内保存的 API Key 与 Base URL/模型配置仅保存在当前浏览器的加密 HttpOnly cookie（study_ai_key、study_ai_config）中，
                不写入 Git 或数据库，也不保存在 localStorage。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                服务端以 SUPABASE_SERVICE_ROLE_KEY 经 HKDF-SHA256 派生加密密钥，再用 AES-256-GCM
                加密；cookie 有效期为 30 天，仅 HTTPS 时带 Secure，本地 http 可用。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                服务端环境变量 AI_API_KEY / AI_BASE_URL / AI_MODEL 优先于站内保存的配置（同时兼容旧
                DEEPSEEK_*）；正式部署推荐在 Vercel 环境变量设置 AI_API_KEY。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                清除浏览器数据或更换浏览器后需重新填写；服务端 SUPABASE_SERVICE_ROLE_KEY
                变更后，已保存的 cookie 会失效。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>请只填写可信的服务商地址：保存后，API Key 会作为 Authorization 请求头发送给该 Base URL。</span>
            </li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
