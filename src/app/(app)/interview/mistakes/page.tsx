"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BookmarkX, Check, Eye, EyeOff, HelpCircle } from "lucide-react";
import Markdown from "@/components/Markdown";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner, Tag } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { DIFFICULTY_LABELS, FAMILIARITY } from "@/lib/constants";
import { formatZhDateTime } from "@/lib/study";
import type { InterviewProgress, InterviewQuestion } from "@/lib/types";

type MistakeItem = { question: InterviewQuestion; progress: InterviewProgress };

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

export default function MistakesPage() {
  const supabase = useMemo(() => createClient(), []);
  const [items, setItems] = useState<MistakeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [qRes, pRes] = await Promise.all([
        supabase.from("interview_questions").select("*").order("sort_order", { ascending: true }),
        supabase.from("interview_progress").select("question_id,familiarity,in_mistakes,updated_at").eq("in_mistakes", true),
      ]);
      const firstError = qRes.error || pRes.error;
      if (firstError) throw firstError;
      const qMap = new Map(((qRes.data || []) as InterviewQuestion[]).map((q) => [q.id, q]));
      const list: MistakeItem[] = [];
      for (const p of (pRes.data || []) as InterviewProgress[]) {
        const q = qMap.get(p.question_id);
        if (q) list.push({ question: q, progress: p });
      }
      list.sort((a, b) => (b.progress.updated_at || "").localeCompare(a.progress.updated_at || ""));
      setItems(list);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load, tick]);

  function toggleOpen(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function removeMistake(item: MistakeItem, markKnown: boolean) {
    if (savingId) return;
    setSavingId(item.question.id);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const nextFamiliarity = markKnown ? "known" : item.progress.familiarity ?? null;
      const { error: upsertError } = await supabase.from("interview_progress").upsert(
        {
          user_id: user.id,
          question_id: item.question.id,
          familiarity: nextFamiliarity,
          in_mistakes: false,
        },
        { onConflict: "user_id,question_id" },
      );
      if (upsertError) throw upsertError;
      setItems((prev) => prev.filter((m) => m.question.id !== item.question.id));
      notifyToast(markKnown ? "已标记为“会”并移出错题本。" : "已移出错题本。", "success");
    } catch (err) {
      notifyToast(`操作失败：${messageOf(err)}`, "error");
    } finally {
      setSavingId(null);
    }
  }

  return (
    <>
      <PageHeader
        kicker="MISTAKE NOTEBOOK · 错题本"
        title="把不会的，慢慢变成会的。"
        description="错题本只收下你主动加入的题。可以在这里重新作答、展开参考答案，再决定是继续留着，还是标记“会”后移出。"
        actions={
          <>
            <span className="drill-count-pill">
              <BookmarkX size={14} /> 错题本 <strong>{items.length}</strong> 题
            </span>
            <Link href="/interview" className="btn btn-secondary btn-sm">
              <ArrowLeft size={14} /> 回到刷题
            </Link>
          </>
        }
      />

      {loading ? (
        <div className="panel">
          <LoadingBlock label="正在整理错题本…" />
        </div>
      ) : error ? (
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>读取错题本失败：</strong>
              {error}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setTick((v) => v + 1)}>
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : items.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<BookmarkX size={23} />}
            title="错题本还是空的"
            description="在刷题时遇到值得反复看的题，点“加入错题本”，它就会出现在这里。错题本不是越多越好，留下真正需要再练的题。"
          >
            <Link href="/interview" className="btn btn-primary btn-sm">
              去刷题
            </Link>
          </EmptyState>
        </div>
      ) : (
        <div className="mistake-list animate-enter">
          {items.map(({ question, progress }, idx) => {
            const open = openIds.has(question.id);
            return (
              <article className="panel mistake-card" key={question.id}>
                <div className="mistake-top">
                  <span className="mistake-index">{String(idx + 1).padStart(2, "0")}</span>
                  <div className="mistake-tags">
                    <Tag tone="clay">{question.category}</Tag>
                    <Tag tone="muted">{DIFFICULTY_LABELS[question.difficulty] || "基础"}</Tag>
                    {progress.familiarity ? <span className={`bank-q-state ${progress.familiarity}`}>{FAMILIARITY[progress.familiarity].label}</span> : null}
                  </div>
                  <span className="mistake-time">{formatZhDateTime(progress.updated_at)} 加入复习</span>
                </div>
                <h2>{question.question}</h2>
                <div className="mistake-toolbar">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => toggleOpen(question.id)} aria-expanded={open}>
                    {open ? <EyeOff size={14} /> : <Eye size={14} />} {open ? "收起参考答案" : "展开参考答案"}
                  </button>
                  <span className="mistake-toolbar-hint">
                    {(question.keywords || []).length ? `关键词：${(question.keywords || []).slice(0, 4).join(" · ")}` : "先开口作答，再对照参考要点"}
                  </span>
                </div>
                {open ? (
                  <div className="mistake-answer animate-enter">
                    <div className="detail-answer-head">
                      <p className="section-eyebrow">REFERENCE ANSWER</p>
                      <h3>参考答案</h3>
                    </div>
                    {question.reference_answer ? <Markdown>{question.reference_answer}</Markdown> : <p className="hint">这道题暂时没有参考答案。</p>}
                    <div className="detail-keywords">
                      <span>关键词</span>
                      <div>{(question.keywords || []).map((k) => <Tag key={k} tone="amber">{k}</Tag>)}</div>
                    </div>
                  </div>
                ) : (
                  <div className="detail-hidden-hint mistake-hidden-hint">
                    <HelpCircle size={16} />
                    <span>参考答案已收起。先自己回答一遍，再展开对照。</span>
                  </div>
                )}
                <div className="mistake-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeMistake({ question, progress }, false)} disabled={savingId !== null}>
                    移出错题本
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => removeMistake({ question, progress }, true)} disabled={savingId !== null}>
                    {savingId === question.id ? <Spinner /> : <Check size={14} />} 已掌握，移出
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
