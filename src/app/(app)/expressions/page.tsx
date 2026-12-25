"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BookmarkPlus, Copy, Mic, Plus, Quote, Search, Trash2 } from "lucide-react";
import ExpressionModal, { type ExpressionSource } from "@/components/ExpressionModal";
import Modal from "@/components/Modal";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { FIXED_EXPRESSION_TAGS } from "@/lib/constants";
import { formatZhDateTime } from "@/lib/study";
import type { ExpressionRow } from "@/lib/types";

const SOURCE_LABEL: Record<string, string> = {
  reference: "来自参考范文",
  feedback: "来自反馈",
  manual: "手动添加",
};

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

export default function ExpressionsPage() {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<ExpressionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState<string>("全部");
  const [modalText, setModalText] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExpressionRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data, error: loadError } = await supabase
        .from("expressions")
        .select("id,text,note,tags,source_type,source_attempt_id,created_at")
        .order("created_at", { ascending: false })
        .limit(500);
      if (loadError) throw loadError;
      setRows((data || []) as ExpressionRow[]);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load, tick]);

  const allTags = useMemo(() => {
    const seen = new Set<string>(FIXED_EXPRESSION_TAGS);
    for (const row of rows) for (const tag of row.tags || []) seen.add(tag);
    return Array.from(seen);
  }, [rows]);

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) for (const tag of row.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
    return counts;
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (selectedTag !== "全部" && !(row.tags || []).includes(selectedTag)) return false;
      if (!q) return true;
      return (
        row.text.toLowerCase().includes(q) ||
        (row.note || "").toLowerCase().includes(q) ||
        (row.tags || []).some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [rows, search, selectedTag]);

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notifyToast("已复制到剪贴板", "success");
    } catch {
      notifyToast("这个浏览器不允许访问剪贴板，可以直接选中文字复制。", "info");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const { error: deleteError } = await supabase.from("expressions").delete().eq("id", deleteTarget.id);
      if (deleteError) throw deleteError;
      notifyToast("已删除这条表达。", "success");
      setDeleteTarget(null);
      setTick((v) => v + 1);
    } catch (err) {
      notifyToast(`删除失败：${messageOf(err)}`, "error");
    } finally {
      setDeleting(false);
    }
  }

  const sourceType: ExpressionSource = "manual";

  return (
    <>
      <PageHeader
        kicker="EXPRESSION BANK · 表达积累"
        title="把好句子，变成自己的表达。"
        description="从参考范文和反馈里收藏好句、连接词与专业表达，也可以手动添加。用固定标签加自由标签，把它们整理成复试时调得出来的语料。"
        actions={
          <>
            <Link href="/speaking" className="btn btn-secondary btn-sm">
              <Mic size={14} /> 去口语练习
            </Link>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setModalText("")}>
              <Plus size={15} /> 手动添加表达
            </button>
          </>
        }
      />

      {loading ? (
        <div className="panel">
          <LoadingBlock label="正在翻开你的表达本…" />
        </div>
      ) : error ? (
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>读取表达积累失败：</strong>
              {error}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setTick((v) => v + 1)}>
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : rows.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<Quote size={23} />}
            title="表达本还空着"
            description="做完一次口语练习后，可以在参考范文和反馈里点“收藏”，把真正想用的句子留下来；也可以现在手动添加一句。"
          >
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
              <Link href="/speaking" className="btn btn-primary btn-sm">
                <Mic size={14} /> 去口语练习
              </Link>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModalText("")}>
                <Plus size={14} /> 手动添加
              </button>
            </div>
          </EmptyState>
        </div>
      ) : (
        <>
          <section className="panel expression-filter-panel animate-enter">
            <div className="expression-search-wrap">
              <Search size={16} aria-hidden="true" />
              <input
                className="input expression-search"
                aria-label="搜索表达内容、标签"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索表达内容、备注或标签…"
              />
              {search ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSearch("")}>
                  清空
                </button>
              ) : null}
            </div>
            <div className="expression-tag-filter" role="group" aria-label="按标签筛选">
              <button type="button" className={`chip ${selectedTag === "全部" ? "active" : ""}`} aria-pressed={selectedTag === "全部"} onClick={() => setSelectedTag("全部")}>
                全部 <small>{rows.length}</small>
              </button>
              {allTags.map((tag) => (
                <button
                  type="button"
                  key={tag}
                  className={`chip ${selectedTag === tag ? "active" : ""}`}
                  aria-pressed={selectedTag === tag}
                  onClick={() => setSelectedTag(tag)}
                >
                  {tag}
                  <small>{tagCounts.get(tag) || 0}</small>
                </button>
              ))}
            </div>
            <p className="expression-filter-note">
              共 {rows.length} 条收藏，当前显示 {filtered.length} 条。标签筛选与搜索可以同时使用。
            </p>
          </section>

          <div className="expression-result-bar">
            <p>
              {selectedTag === "全部" ? "全部标签" : `标签：${selectedTag}`}
              {search.trim() ? ` · 搜索“${search.trim()}”` : ""}
            </p>
            {(search || selectedTag !== "全部") && (
              <button
                type="button"
                className="link-quiet"
                onClick={() => {
                  setSearch("");
                  setSelectedTag("全部");
                }}
              >
                清除筛选
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="panel">
              <EmptyState icon={<Search size={22} />} title="没有符合条件的表达" description="换一个标签或更短的关键词，也可以清除筛选，回到全部收藏。">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setSearch("");
                    setSelectedTag("全部");
                  }}
                >
                  清除筛选
                </button>
              </EmptyState>
            </div>
          ) : (
            <div className="expression-grid animate-enter-delay">
              {filtered.map((row) => (
                <article className="panel expression-card" key={row.id}>
                  <div className="expression-card-mark" aria-hidden="true">
                    <Quote size={17} />
                  </div>
                  <p className="expression-text" lang={row.source_type === "feedback" ? "zh-CN" : "en"}>
                    {row.text}
                  </p>
                  <div className="expression-tags">
                    {(row.tags || []).length ? (
                      (row.tags || []).map((tag) => (
                        <span key={tag} className="tag">
                          {tag}
                        </span>
                      ))
                    ) : (
                      <span className="tag tag-muted">未加标签</span>
                    )}
                  </div>
                  <div className="expression-card-foot">
                    <span className="expression-source">
                      {SOURCE_LABEL[row.source_type] || "收藏"} · {formatZhDateTime(row.created_at)}
                    </span>
                    <div className="expression-card-actions">
                      <button type="button" className="icon-btn" onClick={() => copyText(row.text)} aria-label="复制这条表达" title="复制">
                        <Copy size={14} />
                      </button>
                      <button type="button" className="icon-btn" onClick={() => setDeleteTarget(row)} aria-label="删除这条表达" title="删除">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      <ExpressionModal
        open={modalText !== null}
        onClose={() => setModalText(null)}
        initialText={modalText || ""}
        sourceType={sourceType}
        sourceAttemptId={null}
        onSaved={() => setTick((v) => v + 1)}
      />

      <Modal
        open={deleteTarget !== null}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="删除这条表达？"
        description="删除后无法在这里恢复。"
        footer={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              先留着
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={confirmDelete} disabled={deleting}>
              {deleting ? <Spinner className="spinner-dark" /> : <Trash2 size={14} />}
              {deleting ? "正在删除…" : "确认删除"}
            </button>
          </>
        }
      >
        {deleteTarget ? (
          <div className="delete-summary">
            <p>将删除这条已经收藏的表达：</p>
            <strong>{deleteTarget.text.length > 180 ? `${deleteTarget.text.slice(0, 180)}…` : deleteTarget.text}</strong>
            <p className="hint">它不会影响你的原口语练习记录，只从表达本中移除。</p>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
