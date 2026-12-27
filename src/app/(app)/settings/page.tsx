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
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { notifyToast } from "@/components/ToastHost";
import { LoadingBlock, Notice, PageHeader, Tag } from "@/components/ui";
import {
  BACKUP_MAX_BYTES,
  BACKUP_MAX_MB,
  BACKUP_TABLES,
  parseBackupText,
  type BackupPayload,
  type BackupSummary,
} from "@/lib/backup";
import { exportLearningBackup, restoreLearningBackup } from "@/lib/backup-client";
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
import {
  AI_CONFIG_STORAGE_KEY,
  clearAIConfig,
  fetchAvailableModels,
  getAIConfigStatus,
  readAIConfig,
  saveAIConfig,
  type AIClientConfigStatus,
  type AvailableModelsResult,
} from "@/lib/client-ai";
import { formatZhDateTime } from "@/lib/study";
import styles from "./ai-models.module.css";

type Feedback = { tone: "success" | "error"; text: string };
type BackupPreview = {
  fileName: string;
  payload: BackupPayload;
  summary: BackupSummary;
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

const LOCAL_AI_META: Record<
  "configured" | "none",
  { label: string; tone: "green" | "muted"; detail: string }
> = {
  configured: {
    label: "当前浏览器已配置",
    tone: "green",
    detail: "AI 配置保存在此浏览器的 localStorage 中；请求会由浏览器直接发往下方 Base URL 对应的服务商。",
  },
  none: {
    label: "未配置",
    tone: "muted",
    detail: "尚未在当前浏览器保存 AI 服务配置。请在下方填写并保存；静态站点没有服务端，Key 只保存在本机浏览器。",
  },
};

export default function SettingsPage() {
  const [status, setStatus] = useState<AIClientConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<AIProviderPresetId>("deepseek");
  const [baseUrl, setBaseUrl] = useState(DEFAULT_AI_BASE_URL);
  const [model, setModel] = useState(DEFAULT_AI_MODEL);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [availableModels, setAvailableModels] = useState<AvailableModelsResult | null>(null);
  const [modelsError, setModelsError] = useState("");
  const router = useRouter();
  const backupFileRef = useRef<HTMLInputElement | null>(null);
  const detectSeqRef = useRef(0);
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null);
  const [backupAck, setBackupAck] = useState(false);
  const [backupBusy, setBackupBusy] = useState<"export" | "restore" | null>(null);
  const [backupError, setBackupError] = useState("");
  const [backupSuccess, setBackupSuccess] = useState("");

  useEffect(() => {
    const next = getAIConfigStatus();
    setStatus(next);
    setBaseUrl(next.baseUrl);
    setModel(next.model);
    setProvider(next.provider);
    setLoading(false);
  }, []);

  useEffect(() => {
    return () => {
      // 页面卸载后丢弃仍在进行的模型检测结果，避免对已卸载组件写入状态。
      detectSeqRef.current += 1;
    };
  }, []);

  /** 使正在进行的模型检测结果失效，并清空列表与错误；Base URL 改动或清除配置时调用。 */
  function invalidateModelDetection() {
    detectSeqRef.current += 1;
    setModelsLoading(false);
    setAvailableModels(null);
    setModelsError("");
  }

  /** 重新读取当前浏览器的 AI 配置并同步表单；配置只存在 localStorage，不需要请求服务端。 */
  function refreshStatus(): AIClientConfigStatus {
    const next = getAIConfigStatus();
    setStatus(next);
    setBaseUrl(next.baseUrl);
    setModel(next.model);
    setProvider(next.provider);
    return next;
  }

  function handleProviderChange(value: string) {
    const id = value as AIProviderPresetId;
    setProvider(id);
    const preset = AI_PROVIDER_PRESETS.find((item) => item.id === id);
    // 自定义预设不改动当前地址与模型，方便在已有配置上继续编辑。
    if (preset && preset.id !== "custom") {
      invalidateModelDetection();
      setBaseUrl(preset.baseUrl);
      setModel(preset.model);
    }
  }

  function handleBaseUrlChange(value: string) {
    // 可用模型列表属于某个具体的 Base URL，地址变化后旧列表不再可信。
    invalidateModelDetection();
    setBaseUrl(value);
    setProvider(presetIdForBaseUrl(value));
  }

  /**
   * 检测当前 Base URL 下的可用模型：输入框有 Key 用输入的，留空则用浏览器中已保存的 Key，
   * 两者都没有时提示先填写。只读取列表并展示，不保存配置、不改动已保存的 Key。
   */
  async function handleDetectModels() {
    if (modelsLoading || saving || clearing || loading) return;
    const seq = ++detectSeqRef.current;
    setModelsError("");
    setAvailableModels(null);

    let keyForDetection = apiKey.trim() ? apiKey : "";
    if (!keyForDetection) {
      keyForDetection = readAIConfig()?.apiKey ?? "";
    }
    if (!keyForDetection) {
      setModelsError("请先填写 API Key，再检测可用模型。");
      return;
    }

    setModelsLoading(true);
    try {
      const result = await fetchAvailableModels({ baseUrl, apiKey: keyForDetection });
      if (seq !== detectSeqRef.current) return;
      setAvailableModels(result);
    } catch (error) {
      if (seq !== detectSeqRef.current) return;
      setAvailableModels(null);
      setModelsError(
        error instanceof Error
          ? error.message
          : "检测可用模型失败，请稍后重试，或继续手动填写模型名称。",
      );
    } finally {
      if (seq === detectSeqRef.current) setModelsLoading(false);
    }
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
    } else if (!status?.hasKey) {
      return showError("请填写 API Key：长度 8–300 个字符，且不能包含空格或换行。");
    }

    setSaving(true);
    try {
      saveAIConfig({
        apiKey: keyOmitted ? null : apiKey,
        baseUrl: baseResult.value,
        model: modelResult.value,
      });
      setApiKey("");
      setShowKey(false);
      refreshStatus();
      const message = "AI 服务配置已保存到当前浏览器（localStorage）。";
      setFeedback({ tone: "success", text: message });
      notifyToast(message, "success");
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
      clearAIConfig();
      invalidateModelDetection();
      setApiKey("");
      setShowKey(false);
      refreshStatus();
      const message = "已清除当前浏览器保存的 AI 配置与 API Key。";
      setFeedback({ tone: "success", text: message });
      notifyToast(message, "success");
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
      // 纯静态模式：浏览器用当前登录会话（JWT + RLS）读取 12 张表并生成与旧接口一致的 JSON 文本。
      const exported = await exportLearningBackup();
      const blob = new Blob([exported.json], { type: "application/json; charset=utf-8" });
      const filename = exported.filename;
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
      setBackupPreview({
        fileName: file.name || "备份文件",
        payload: parsed.payload,
        summary: parsed.summary,
      });
      notifyToast("已读取备份文件，请核对预览后确认是否恢复。", "info");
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
    if (!preview || backupBusy || !backupAck) return;
    const confirmed = window.confirm(
      `即将用“${preview.fileName}”覆盖当前账号的 ${preview.summary.totalRows} 条学习记录。此操作不能撤销，建议先导出当前备份。确认继续吗？`,
    );
    if (!confirmed) return;
    setBackupBusy("restore");
    setBackupError("");
    setBackupSuccess("");
    try {
      // 纯静态模式：浏览器内完成快照、预检、覆盖恢复与失败回滚；文献打卡通过受控数据库 RPC 恢复。
      const outcome = await restoreLearningBackup(preview.payload);
      if (!outcome.ok) throw new Error(outcome.error);
      const totalRows = outcome.totalRows;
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

  const meta = status ? LOCAL_AI_META[status.configured ? "configured" : "none"] : null;
  const busy = saving || clearing;
  const hasSavedKey = Boolean(status?.hasKey);

  return (
    <div>
      <PageHeader
        kicker="SYSTEM · SETTINGS"
        title="设置"
        description="配置 OpenAI 兼容的 AI 服务（DeepSeek、OpenAI、通义千问、智谱、Kimi、硅基流动或自定义）。AI 配置只保存在当前浏览器（localStorage），请求会直接从浏览器发往服务商；也可在下方导出或恢复当前账号的学习数据。"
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
                当前保存在此浏览器（localStorage）。静态站点没有服务端：API Key 只保存在当前浏览器，请求会直接从浏览器发往你填写的服务商，请只在个人设备使用；已有 Key 不会在页面回显。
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
                <strong>当前状态：{meta.label}</strong>
                <p>{meta.detail}</p>
                <p>
                  当前 Base URL：{status.baseUrl}；模型：{status.model}
                </p>
              </div>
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
              <div className={styles.detectRow}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleDetectModels}
                  disabled={busy || loading || modelsLoading}
                  aria-busy={modelsLoading}
                  aria-describedby="ai-model-detect-hint"
                >
                  <RefreshCw
                    size={14}
                    aria-hidden="true"
                    className={modelsLoading ? styles.spin : undefined}
                  />
                  {modelsLoading ? "正在检测…" : "检测可用模型"}
                </button>
                <span className={styles.detectHint} id="ai-model-detect-hint">
                  使用当前 Base URL 与 API Key 读取服务商的 /models 列表（Key 留空时使用已保存的 Key）；
                  只读取列表，不会自动保存配置。
                </span>
              </div>
              <p className="hint" id="ai-model-hint">
                长度 1–120 个字符，不能包含换行；具体模型 ID 以服务商文档或控制台为准。
              </p>
              {modelsError ? (
                <div className={styles.modelError} role="alert">
                  {modelsError}
                </div>
              ) : null}
              {availableModels ? (
                <div className={styles.modelResults} role="region" aria-label="检测到的可用模型">
                  <div className={styles.modelResultsHead}>
                    <strong aria-live="polite">检测到 {availableModels.total} 个可用模型</strong>
                    <span className={styles.modelResultsHint}>
                      {availableModels.truncated
                        ? `仅显示前 ${availableModels.models.length} 个；点击即可填入上方“模型”输入框。`
                        : "点击即可填入上方“模型”输入框，也可以继续手动填写。"}
                    </span>
                  </div>
                  <div className={styles.modelGrid} role="group" aria-label="可选模型">
                    {availableModels.models.map((id) => (
                      <button
                        key={id}
                        type="button"
                        className={styles.modelChip}
                        aria-pressed={model.trim() === id}
                        title={`填入模型 ${id}`}
                        onClick={() => setModel(id)}
                      >
                        {id}
                      </button>
                    ))}
                  </div>
                  <p className={styles.modelFootnote}>
                    填入后仍需点击“保存到当前浏览器”才会生效；检测不会修改已保存的配置或 API Key。
                  </p>
                </div>
              ) : null}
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
                  ? "当前浏览器已保存 API Key（仅保存在本机 localStorage），留空保持不变；填写新 Key 会覆盖旧 Key，旧 Key 不会回显。"
                  : "长度 8–300 个字符，不能包含空格或换行。Key 只保存在当前浏览器的 localStorage 中，不会在页面回显，也不会发送给本站服务端。"}
              </p>
            </div>

            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={busy || loading}>
                <Save size={15} />
                {saving ? "正在保存…" : "保存到当前浏览器"}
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
                当前保存在此浏览器（localStorage，键名 {AI_CONFIG_STORAGE_KEY}）：包含 API Key、Base URL 与模型。
                本站是纯静态站点，没有服务端；这些配置不会上传到本站服务器，也不会写入 Git 或数据库。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                保存后，浏览器会直接从你的设备向你填写的 Base URL 发送请求，并把 API Key 放在 Authorization
                请求头中。请只在个人设备使用，并只填写可信的服务商地址。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                与 HttpOnly cookie 不同，localStorage 中的内容可被同一浏览器下的页面脚本读取。请避免在公共电脑、共享浏览器
                或不受信任的浏览器扩展环境中保存 Key。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                清除浏览器数据、使用无痕模式或更换浏览器后需重新填写；API Key 不会在页面回显，使用后可在上方“清除已保存配置”。
              </span>
            </li>
            <li>
              <ShieldCheck size={15} />
              <span>
                部分服务商可能限制浏览器跨域（CORS）直连；若提示无法连接，请确认服务商允许浏览器直接访问，或更换其他服务商。
              </span>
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
              备份与恢复都在当前浏览器中通过你的登录会话（JWT + RLS）直接访问数据库，不需要本站服务端。
              备份不含 API Key、cookie、密码/登录凭据、共享教材、口语题库、内置面试题库或他人的数据；AI 配置另行保存在当前浏览器的 localStorage 中，不随备份导出。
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
              选择本系统导出的 JSON 备份文件。读取后只在本机预览，不会立即改动数据；勾选确认并在弹窗中再次确认后，才会通过当前登录会话在浏览器中提交覆盖恢复。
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
              会被忽略，所有记录一律归属当前登录账号；其它 {BACKUP_TABLES.length - 1} 张表通过当前账号的 RLS 权限写入，文献打卡通过受控数据库函数整表恢复。
              AI 服务配置（API Key、Base URL、模型）与登录状态不会被修改。
            </Notice>

            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 9,
                marginTop: 14,
                color: "var(--color-ink-soft)",
                fontSize: 12,
                lineHeight: 1.7,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={backupAck}
                onChange={(event) => setBackupAck(event.target.checked)}
                disabled={backupBusy !== null}
                style={{ width: 15, height: 15, marginTop: 3, flex: "0 0 15px", accentColor: "var(--color-pine-700)" }}
              />
              <span>我已了解：导入会覆盖当前账号现有的学习数据，且不能自动撤销；建议先导出当前备份。</span>
            </label>

            <div className="settings-actions">
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleBackupRestore}
                disabled={backupBusy !== null || !backupAck}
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
          AI 服务配置（API Key、Base URL、模型）单独保存在当前浏览器的 localStorage 中，不随备份导出，也不会被恢复操作修改或清除。
          恢复采用“先抓取当前完整快照，再覆盖写入；失败时自动用快照回滚”的补偿机制，并非数据库事务；回滚也失败时会明确提示当前数据可能不完整。
          恢复由当前登录会话在浏览器中经 RLS 直连数据库完成，不使用 service role Key。
          历史文献打卡（含原有的补卡标记）通过受控数据库函数 <code>restore_literature_records</code> 整表原子恢复，可恢复超过 7 天的历史记录，不放松普通打卡/补卡规则；
          首次使用前请由管理员在 Supabase 执行 <code>supabase/migrations/202612270006_literature_restore_rpc.sql</code> 迁移，未执行时恢复会在文献打卡阶段失败并提示，已改动的其它表会按快照回滚。
          恢复期间请勿在其他页面并发写入，以免回滚快照时覆盖这些新改动。
        </p>
      </section>
    </div>
  );
}
