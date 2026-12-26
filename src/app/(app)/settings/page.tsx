"use client";

import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { notifyToast } from "@/components/ToastHost";
import { InlineError, LoadingBlock, Notice, PageHeader, Tag } from "@/components/ui";
import {
  BACKUP_MAX_BYTES,
  BACKUP_MAX_MB,
  BACKUP_TABLES,
  formatExportFilename,
  getBackupRestoreBlockers,
  parseBackupText,
  type BackupPayload,
  type BackupSummary,
} from "@/lib/backup";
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
import { formatZhDateTime, todayShanghai } from "@/lib/study";

type AISource = "mock" | "env" | "cookie" | "none";
type AIStatus = {
  configured: boolean;
  source: AISource;
  baseUrl: string;
  model: string;
  hasSavedKey: boolean;
};
type Feedback = { tone: "success" | "error"; text: string };
type BackupPreview = {
  fileName: string;
  payload: BackupPayload;
  summary: BackupSummary;
  blockers: string[];
};

const BACKUP_COLUMNS_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
  gap: 18,
};
const BACKUP_SUBPANEL_STYLE: CSSProperties = {
  padding: "16px 16px 14px",
  border: "1px solid rgba(30, 58, 138, 0.075)",
  borderRadius: 16,
  background: "rgba(239, 246, 255, 0.45)",
};
const BACKUP_SUBHEADING_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  margin: "0 0 6px",
  color: "var(--color-pine-950)",
  fontSize: 14,
};
const BACKUP_COPY_STYLE: CSSProperties = {
  margin: "0 0 12px",
  color: "var(--color-ink-soft)",
  fontSize: 12,
  lineHeight: 1.8,
};
const BACKUP_HIDDEN_INPUT_STYLE: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
  opacity: 0,
};
const BACKUP_COUNT_GRID_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
  gap: 8,
};
const BACKUP_COUNT_CELL_STYLE: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 8,
  padding: "8px 10px",
  borderRadius: 10,
  border: "1px solid rgba(30, 58, 138, 0.075)",
  background: "rgba(239, 246, 255, 0.62)",
  color: "var(--color-ink-soft)",
  fontSize: 12,
};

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
  const router = useRouter();
  const backupFileRef = useRef<HTMLInputElement | null>(null);
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null);
  const [backupAck, setBackupAck] = useState(false);
  const [backupBusy, setBackupBusy] = useState<"export" | "restore" | null>(null);
  const [backupError, setBackupError] = useState("");
  const [backupSuccess, setBackupSuccess] = useState("");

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

  function resetBackupFileInput() {
    if (backupFileRef.current) backupFileRef.current.value = "";
  }

  function clearBackupSelection() {
    setBackupPreview(null);
    setBackupAck(false);
    setBackupError("");
    resetBackupFileInput();
  }

  async function handleBackupExport() {
    if (backupBusy) return;
    setBackupBusy("export");
    setBackupError("");
    setBackupSuccess("");
    try {
      const response = await fetch("/api/settings/backup", { method: "GET", cache: "no-store" });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        throw new Error(apiError(payload, "导出学习数据备份失败，请稍后重试。"));
      }
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const matched = /filename="([A-Za-z0-9._-]+)"/i.exec(disposition);
      const filename = matched?.[1] ?? formatExportFilename(new Date());
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.rel = "noopener";
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      }
      const message = "已生成备份文件并开始下载，请妥善保管（文件包含你的学习记录）。";
      setBackupSuccess(message);
      notifyToast(message, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "导出学习数据备份失败，请稍后重试。";
      setBackupError(message);
      notifyToast(message, "error");
    } finally {
      setBackupBusy(null);
    }
  }

  async function handleBackupFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || backupBusy) return;
    setBackupError("");
    setBackupSuccess("");
    setBackupPreview(null);
    setBackupAck(false);
    try {
      if (file.size > BACKUP_MAX_BYTES) {
        throw new Error(`备份文件超过 ${BACKUP_MAX_MB} MB 上限，无法导入。`);
      }
      const text = await file.text();
      const parsed = parseBackupText(text);
      if (!parsed.ok) throw new Error(parsed.error);
      const blockers = getBackupRestoreBlockers(parsed.payload, todayShanghai());
      setBackupPreview({
        fileName: file.name || "备份文件",
        payload: parsed.payload,
        summary: parsed.summary,
        blockers,
      });
      if (blockers.length > 0) {
        notifyToast("该备份当前无法直接恢复，请查看预览中的原因。", "error");
      } else {
        notifyToast("已读取备份文件，请核对预览后确认是否恢复。", "info");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "读取备份文件失败，请重试。";
      setBackupError(message);
      notifyToast(message, "error");
    } finally {
      resetBackupFileInput();
    }
  }

  async function handleBackupRestore() {
    const preview = backupPreview;
    if (!preview || backupBusy || !backupAck || preview.blockers.length > 0) return;
    const confirmed = window.confirm(
      `即将用“${preview.fileName}”覆盖当前账号的 ${preview.summary.totalRows} 条学习记录。此操作不能撤销，建议先导出当前备份。确认继续吗？`,
    );
    if (!confirmed) return;
    setBackupBusy("restore");
    setBackupError("");
    setBackupSuccess("");
    try {
      const response = await fetch("/api/settings/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preview.payload),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiError(payload, "导入学习数据备份失败，请稍后重试。"));
      const totalRows =
        payload &&
        typeof payload === "object" &&
        typeof (payload as { totalRows?: unknown }).totalRows === "number"
          ? (payload as { totalRows: number }).totalRows
          : preview.summary.totalRows;
      const message = `恢复完成：已按备份覆盖当前账号的学习数据，共恢复 ${totalRows} 条记录。AI 服务配置未受影响。`;
      setBackupSuccess(message);
      setBackupPreview(null);
      setBackupAck(false);
      resetBackupFileInput();
      notifyToast("学习数据恢复完成。", "success");
      router.refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : "导入学习数据备份失败，请稍后重试。";
      setBackupError(message);
      notifyToast(message, "error");
    } finally {
      setBackupBusy(null);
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
        description="配置 OpenAI 兼容的 AI 服务（DeepSeek、OpenAI、通义千问、智谱、Kimi、硅基流动或自定义），查看当前生效的配置来源；也可在下方导出或恢复当前账号的学习数据。"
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

      <section
        className="panel settings-card settings-backup"
        aria-labelledby="settings-backup-title"
        style={{ marginTop: 22, maxWidth: 1120 }}
      >
        <div className="settings-card-head">
          <div>
            <p className="section-eyebrow">DATA BACKUP · EXPORT &amp; RESTORE</p>
            <h2 id="settings-backup-title" className="section-title">
              数据备份与恢复
            </h2>
            <p className="section-subtitle">
              导出当前账号的全部学习数据为一个 JSON 文件；也可以选择由本系统导出的备份文件，先预览、确认后再覆盖恢复。
              备份不含 API Key、cookie、密码/登录凭据、共享教材、口语题库、内置面试题库或他人的数据。
            </p>
          </div>
          <Tag tone="green">仅当前账号</Tag>
        </div>

        <div style={BACKUP_COLUMNS_STYLE}>
          <div style={BACKUP_SUBPANEL_STYLE}>
            <h3 style={BACKUP_SUBHEADING_STYLE}>
              <Download size={16} aria-hidden="true" />
              导出备份
            </h3>
            <p style={BACKUP_COPY_STYLE}>
              下载一个 JSON 文件，包含章节笔记、闪卡与复习记录、教材高亮、文献打卡、口语练习、表达积累、自导入面试题、刷题进度以及模拟面试记录。
              内置题目、共享教材与口语题库本身不会被导出；内置题库上的刷题进度会随备份导出。
            </p>
            <div className="settings-actions" style={{ marginTop: 0 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleBackupExport}
                disabled={backupBusy !== null}
              >
                <Download size={15} />
                {backupBusy === "export" ? "正在生成备份…" : "导出全部学习数据"}
              </button>
            </div>
            <p className="hint" style={{ marginTop: 12 }}>
              文件名形如 fushi-backup-YYYYMMDD-HHmm.json（上海时间），最大 {BACKUP_MAX_MB} MB；请把备份文件保存在可信的位置。
            </p>
          </div>

          <div style={BACKUP_SUBPANEL_STYLE}>
            <h3 style={BACKUP_SUBHEADING_STYLE}>
              <Upload size={16} aria-hidden="true" />
              导入恢复
            </h3>
            <p style={BACKUP_COPY_STYLE}>
              选择本系统导出的 JSON 备份文件。读取后只在本机预览，不会立即改动数据；勾选确认并在弹窗中再次确认后，才会提交服务端覆盖恢复。
            </p>
            <input
              ref={backupFileRef}
              id="backup-file-input"
              type="file"
              accept="application/json,.json"
              onChange={handleBackupFileChange}
              disabled={backupBusy !== null}
              style={BACKUP_HIDDEN_INPUT_STYLE}
              aria-label="选择备份文件"
            />
            <div className="settings-actions" style={{ marginTop: 0 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => backupFileRef.current?.click()}
                disabled={backupBusy !== null}
              >
                <Upload size={15} />
                {backupPreview ? "重新选择备份文件" : "选择备份文件"}
              </button>
              {backupPreview ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={clearBackupSelection}
                  disabled={backupBusy !== null}
                >
                  取消选择
                </button>
              ) : null}
            </div>
            <p className="hint" style={{ marginTop: 12 }}>
              仅支持本系统导出的版本 1 完整备份，文件大小不超过 {BACKUP_MAX_MB} MB；其他 JSON、未知字段、未知数据表或未知版本都会被拒绝。
            </p>
          </div>
        </div>

        {backupPreview ? (
          <div
            role="region"
            aria-label="备份预览"
            style={{
              marginTop: 18,
              padding: 16,
              border: "1px solid rgba(30, 58, 138, 0.075)",
              borderRadius: 16,
              background: "rgba(239, 246, 255, 0.3)",
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <strong style={{ color: "var(--color-pine-950)", fontSize: 14, overflowWrap: "anywhere" }}>
                备份预览 · {backupPreview.fileName}
              </strong>
              <span style={{ color: "var(--color-ink-soft)", fontSize: 12 }}>
                导出时间：{formatZhDateTime(backupPreview.summary.exportedAt)}（上海时间）
              </span>
            </div>
            <p style={{ margin: "8px 0 12px", color: "var(--color-ink-soft)", fontSize: 12, lineHeight: 1.75 }}>
              共{" "}
              <strong style={{ color: "var(--color-pine-950)" }}>{backupPreview.summary.totalRows}</strong>{" "}
              条记录，其中 {backupPreview.summary.nonEmptyTableCount} 张表非空（{BACKUP_TABLES.length} 张表已检查）。
            </p>
            <div style={BACKUP_COUNT_GRID_STYLE}>
              {backupPreview.summary.rows.map((row) => (
                <div key={row.name} style={BACKUP_COUNT_CELL_STYLE}>
                  <span>{row.label}</span>
                  <strong style={{ color: "var(--color-pine-950)", fontVariantNumeric: "tabular-nums" }}>
                    {row.count}
                  </strong>
                </div>
              ))}
            </div>

            <Notice className="settings-feedback" tone="neutral">
              导入会覆盖当前账号的学习数据（含记录 ID 与关联关系），建议先导出当前备份。备份中的 user_id / owner_id
              会被忽略，所有记录一律归属当前登录账号；AI 服务配置（API Key、Base URL、模型）与登录状态不会被修改。
            </Notice>

            {backupPreview.blockers.length > 0 ? (
              <div style={{ marginTop: 12 }}>
                <InlineError>该备份当前无法直接恢复：{backupPreview.blockers.join(" ")}</InlineError>
              </div>
            ) : null}

            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 9,
                marginTop: 14,
                color: "var(--color-ink-soft)",
                fontSize: 12,
                lineHeight: 1.7,
                cursor: backupPreview.blockers.length > 0 ? "not-allowed" : "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={backupAck}
                onChange={(event) => setBackupAck(event.target.checked)}
                disabled={backupBusy !== null || backupPreview.blockers.length > 0}
                style={{ width: 15, height: 15, marginTop: 3, flex: "0 0 15px", accentColor: "var(--color-pine-700)" }}
              />
              <span>我已了解：导入会覆盖当前账号现有的学习数据，且不能自动撤销；建议先导出当前备份。</span>
            </label>

            <div className="settings-actions">
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleBackupRestore}
                disabled={backupBusy !== null || !backupAck || backupPreview.blockers.length > 0}
              >
                <RotateCcw size={15} />
                {backupBusy === "restore" ? "正在覆盖恢复并校验…" : "确认覆盖并恢复"}
              </button>
            </div>
          </div>
        ) : null}

        {backupError ? (
          <Notice tone="error" className="settings-feedback">
            {backupError}
          </Notice>
        ) : null}
        {backupSuccess ? (
          <Notice tone="success" className="settings-feedback">
            {backupSuccess}
          </Notice>
        ) : null}

        <p className="hint" style={{ marginTop: 14 }}>
          <strong>备份不包含：</strong>API Key、cookie、密码或登录凭据、共享教材、口语题库、内置面试题库，以及其他账号的数据。
          恢复采用“先抓取当前完整快照，再覆盖写入；失败时尽量用快照回滚”的补偿机制，并非数据库事务；回滚也失败时会明确提示当前数据可能不完整。
          受现有文献补卡触发器限制，部分历史文献打卡可能无法直接恢复，预览中会提前给出阻断原因，此时不会改动任何数据。
        </p>
      </section>
    </div>
  );
}
