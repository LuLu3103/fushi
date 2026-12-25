"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Plus, X } from "lucide-react";
import Modal from "./Modal";
import { notifyToast } from "./ToastHost";
import { Spinner } from "./ui";
import { createClient } from "@/lib/supabase/client";
import { FIXED_EXPRESSION_TAGS } from "@/lib/constants";

export type ExpressionSource = "reference" | "feedback" | "manual";

export default function ExpressionModal({
  open,
  onClose,
  initialText,
  sourceType,
  sourceAttemptId,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initialText: string;
  sourceType: ExpressionSource;
  sourceAttemptId?: string | null;
  onSaved?: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [text, setText] = useState(initialText);
  const [tags, setTags] = useState<string[]>([]);
  const [customTags, setCustomTags] = useState<string[]>([]);
  const [customInput, setCustomInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setText(initialText);
    setTags([]);
    setCustomTags([]);
    setCustomInput("");
    setError("");
  }, [open, initialText]);

  function toggleFixed(tag: string) {
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  }

  function addCustomTag() {
    const pieces = customInput
      .split(/[,，;；]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!pieces.length) return;
    const existing = new Set([...tags, ...customTags, ...FIXED_EXPRESSION_TAGS]);
    const added: string[] = [];
    for (const raw of pieces) {
      const tag = raw.slice(0, 20);
      if (!existing.has(tag)) {
        existing.add(tag);
        added.push(tag);
      }
    }
    if (added.length) {
      setCustomTags((prev) => [...prev, ...added]);
      setCustomInput("");
    } else {
      notifyToast("这个标签已经存在了。", "info");
    }
  }

  function removeCustomTag(tag: string) {
    setCustomTags((prev) => prev.filter((t) => t !== tag));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError("");
    const cleanText = text.trim();
    if (!cleanText) {
      setError("要收藏的表达不能为空。");
      return;
    }
    setSaving(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const allTags = Array.from(new Set([...tags, ...customTags]));
      const { error: insertError } = await supabase.from("expressions").insert({
        user_id: user.id,
        text: cleanText,
        tags: allTags,
        source_type: sourceType,
        source_attempt_id: sourceAttemptId || null,
      });
      if (insertError) throw insertError;
      notifyToast("已收藏到表达积累", "success");
      onSaved?.();
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : "发生了未知错误";
      setError(`收藏失败：${message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title="收藏这段表达"
      description="放进你的表达积累，之后可以按标签筛选与搜索。"
      footer={
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button type="submit" form="expression-form" className="btn btn-primary btn-sm" disabled={saving}>
            {saving ? <Spinner /> : <Check size={14} />}
            {saving ? "收藏中…" : "保存表达"}
          </button>
        </>
      }
    >
      <form id="expression-form" onSubmit={save} noValidate>
        <div className="field">
          <label className="label" htmlFor="expression-text">
            表达内容
          </label>
          <textarea
            id="expression-text"
            className="textarea"
            style={{ minHeight: 96 }}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={2000}
            disabled={saving}
            autoFocus
          />
        </div>
        <div className="field">
          <span className="label">固定标签</span>
          <div className="expression-tags" role="group" aria-label="选择固定标签">
            {FIXED_EXPRESSION_TAGS.map((tag) => {
              const active = tags.includes(tag);
              return (
                <button key={tag} type="button" className={`chip ${active ? "active" : ""}`} aria-pressed={active} onClick={() => toggleFixed(tag)}>
                  {tag}
                </button>
              );
            })}
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="expression-custom-tag">
            自由标签
          </label>
          <div className="custom-tag-row">
            <input
              id="expression-custom-tag"
              className="input"
              value={customInput}
              onChange={(event) => setCustomInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addCustomTag();
                }
              }}
              placeholder="输入标签后按 Enter，可用逗号一次添加多个"
              maxLength={80}
              disabled={saving}
            />
            <button type="button" className="btn btn-secondary btn-sm" onClick={addCustomTag} disabled={saving || !customInput.trim()}>
              <Plus size={14} /> 添加
            </button>
          </div>
          {customTags.length ? (
            <div className="expression-tags" style={{ marginTop: 9 }}>
              {customTags.map((tag) => (
                <span key={tag} className="tag tag-clay custom-tag">
                  {tag}
                  <button type="button" onClick={() => removeCustomTag(tag)} aria-label={`移除标签 ${tag}`} disabled={saving}>
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <p className="hint">标签可多选，也可以不选。固定标签用于快速复习，自由标签留给你的个人习惯。</p>
        </div>
        {error ? (
          <div className="notice notice-error" role="alert">
            {error}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
