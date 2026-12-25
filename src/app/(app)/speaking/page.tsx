"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BookmarkPlus, Check, Mic, Send, Sparkles } from "lucide-react";
import ExpressionModal, { type ExpressionSource } from "@/components/ExpressionModal";
import Modal from "@/components/Modal";
import SpeakingFeedbackView, { ReferenceAnswerBlock } from "@/components/SpeakingFeedbackView";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { SPEAKING_CATEGORIES } from "@/lib/constants";
import { formatZhDateTime } from "@/lib/study";
import type { SpeakingAttempt, SpeakingQuestion } from "@/lib/types";

type Tab = "practice" | "history";

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

export default function SpeakingPage() {
  const supabase = useMemo(() => createClient(), []);
  const [questions, setQuestions] = useState<SpeakingQuestion[]>([]);
  const [attempts, setAttempts] = useState<SpeakingAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("practice");
  const [category, setCategory] = useState<string>("全部");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [lastAttempt, setLastAttempt] = useState<SpeakingAttempt | null>(null);
  const [lastMock, setLastMock] = useState(false);
  const [historyAttempt, setHistoryAttempt] = useState<SpeakingAttempt | null>(null);
  const [exprModal, setExprModal] = useState<{
    text: string;
    source: ExpressionSource;
    attemptId: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [qRes, aRes] = await Promise.all([
        supabase.from("speaking_questions").select("*").order("sort_order", { ascending: true }),
        supabase.from("speaking_attempts").select("*").order("created_at", { ascending: false }).limit(150),
      ]);
      const firstError = qRes.error || aRes.error;
      if (firstError) throw firstError;
      const qs = (qRes.data || []) as SpeakingQuestion[];
      const ats = (aRes.data || []) as SpeakingAttempt[];
      setQuestions(qs);
      setAttempts(ats);
      setSelectedId((prev) => prev || qs[0]?.id || null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(
    () => (category === "全部" ? questions : questions.filter((q) => q.category === category)),
    [questions, category],
  );
  const selected = useMemo(() => questions.find((q) => q.id === selectedId) || null, [questions, selectedId]);
  const attemptedIds = useMemo(() => new Set(attempts.map((a) => a.question_id).filter(Boolean) as string[]), [attempts]);
  const words = answer.trim() ? answer.trim().split(/\s+/).filter(Boolean).length : 0;

  function resetPracticeState() {
    setAnswer("");
    setLastAttempt(null);
    setLastMock(false);
    setSubmitError("");
    setTab("practice");
  }

  function selectQuestion(id: string | null) {
    if (id === selectedId) return;
    setSelectedId(id);
    resetPracticeState();
  }

  function chooseCategory(next: string) {
    setCategory(next);
    const list = next === "全部" ? questions : questions.filter((q) => q.category === next);
    if (!selectedId || !list.some((q) => q.id === selectedId)) {
      selectQuestion(list[0]?.id || null);
    }
  }

  async function submitAnswer() {
    if (submitting || !selected || lastAttempt) return;
    const clean = answer.trim();
    setSubmitError("");
    if (clean.length < 20) {
      setSubmitError("请至少写 20 个字符的英文回答，再交给 AI 反馈。");
      return;
    }
    if (clean.length > 6000) {
      setSubmitError("回答过长，请控制在 6000 字符以内。");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/ai/speaking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: selected.id, answer: clean }),
      });
      const data = (await response.json().catch(() => ({}))) as { attempt?: SpeakingAttempt; mock?: boolean; error?: string };
      if (!response.ok || !data.attempt) throw new Error(data.error || "生成反馈失败，请稍后重试。");
      setLastAttempt(data.attempt);
      setLastMock(Boolean(data.mock));
      setAttempts((prev) => [data.attempt!, ...prev].slice(0, 150));
      notifyToast("反馈已生成，并保存到练习记录。", "success");
    } catch (err) {
      setSubmitError(messageOf(err));
    } finally {
      setSubmitting(false);
    }
  }

  function collect(text: string, source: "feedback" | "reference", attemptId?: string | null) {
    setExprModal({ text, source, attemptId: attemptId || lastAttempt?.id || null });
  }

  function retryAttempt(attempt: SpeakingAttempt) {
    const q = questions.find((item) => item.id === attempt.question_id) || questions.find((item) => item.question === attempt.question_snapshot);
    if (!q) {
      notifyToast("这道题已不在当前题库中，无法重新练习。", "info");
      return;
    }
    setHistoryAttempt(null);
    setCategory("全部");
    // 即使重练的是当前选中的同一道题，也要清空上一轮作答并回到练习页。
    setSelectedId(q.id);
    resetPracticeState();
  }

  return (
    <>
      <PageHeader
        kicker="SPEAKING LAB · 英语口语"
        title="先开口，再让表达变得更清楚。"
        description="围绕复试问答场景练习英文文字表达。提交后获得内容完整性与连贯性反馈，并对照该题固定参考范文，把好用的一句收藏下来。"
        actions={
          <>
            <span className="speaking-count-pill">
              <Mic size={14} /> 已练习 <strong>{attempts.length}</strong> 次
            </span>
            <Link href="/expressions" className="btn btn-secondary btn-sm">
              <BookmarkPlus size={14} /> 表达积累
            </Link>
          </>
        }
      />

      <div className="segmented-tabs" role="tablist" aria-label="口语练习导航">
        <button type="button" role="tab" aria-selected={tab === "practice"} className={`segment-tab ${tab === "practice" ? "active" : ""}`} onClick={() => setTab("practice")}>
          练习口语 <span>{questions.length} 题</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "history"} className={`segment-tab ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>
          练习记录 <span>{attempts.length} 次</span>
        </button>
      </div>

      {loading ? (
        <div className="panel">
          <LoadingBlock label="正在打开口语题库…" />
        </div>
      ) : error ? (
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>口语题库读取失败：</strong>
              {error}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => load()}>
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : questions.length === 0 ? (
        <div className="panel">
          <EmptyState icon={<Mic size={22} />} title="口语题库还没有内容" description="在本地运行 npm run db:seed，把内置的 24 道口语题和固定参考范文导入 Supabase。" />
        </div>
      ) : tab === "practice" ? (
        <div className="speaking-layout animate-enter">
          <aside className="panel question-library" aria-label="口语题目库">
            <div className="library-head">
              <div>
                <p className="section-eyebrow">QUESTION BANK</p>
                <h2 className="section-title">口语题目库</h2>
              </div>
              <span className="library-count">{filtered.length} 题</span>
            </div>
            <div className="library-categories" role="tablist" aria-label="口语题目分类">
              {["全部", ...SPEAKING_CATEGORIES].map((cat) => (
                <button
                  type="button"
                  key={cat}
                  role="tab"
                  aria-selected={category === cat}
                  className={`chip ${category === cat ? "active" : ""}`}
                  onClick={() => chooseCategory(cat)}
                >
                  {cat}
                  <small>{cat === "全部" ? questions.length : questions.filter((q) => q.category === cat).length}</small>
                </button>
              ))}
            </div>
            <div className="question-list">
              {filtered.map((q, idx) => (
                <button
                  type="button"
                  key={q.id}
                  className={`question-item ${q.id === selectedId ? "active" : ""}`}
                  onClick={() => selectQuestion(q.id)}
                  aria-current={q.id === selectedId ? "true" : undefined}
                >
                  <span className="question-item-num">{String(idx + 1).padStart(2, "0")}</span>
                  <span className="question-item-body">
                    <span className="question-item-text" lang="en">
                      {q.question}
                    </span>
                    <span className="question-item-meta">{q.category}</span>
                  </span>
                  {attemptedIds.has(q.id) ? (
                    <span className="question-done" title="已经练习过">
                      <Check size={12} />
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </aside>

          <div className="speaking-main">
            {selected ? (
              <>
                <article className="panel practice-card">
                  <div className="practice-top">
                    <span className="tag tag-clay">{selected.category}</span>
                    <span className="practice-id">题目 {selected.id}</span>
                    {attemptedIds.has(selected.id) ? <span className="practice-done">已练过，可再次提交</span> : null}
                  </div>
                  <p className="practice-question-zh">{selected.question_zh}</p>
                  <h2 className="practice-question" lang="en">
                    {selected.question}
                  </h2>
                  {Array.isArray(selected.prompts) && selected.prompts.length ? (
                    <div className="prompt-list">
                      <span className="prompt-label">可以这样展开</span>
                      <div className="prompt-chips">
                        {selected.prompts.map((prompt) => (
                          <span key={prompt} className="prompt-chip">
                            {prompt}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="practice-answer-area">
                    <div className="practice-answer-label">
                      <label htmlFor="speaking-answer">你的英文回答</label>
                      <span>{words} words · 建议写到能说清楚 1–2 个观点</span>
                    </div>
                    <textarea
                      id="speaking-answer"
                      className="textarea practice-textarea"
                      value={answer}
                      onChange={(event) => setAnswer(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                          event.preventDefault();
                          submitAnswer();
                        }
                      }}
                      readOnly={Boolean(lastAttempt)}
                      placeholder="Write your answer in English…&#10;&#10;可以先直接回应题目，再用一个具体经历或理由展开。"
                      disabled={submitting}
                      spellCheck
                      lang="en"
                    />
                    <div className="practice-submit-row">
                      <span className="practice-tip">Ctrl / ⌘ + Enter 也可以提交 · 反馈仅作辅助</span>
                      {lastAttempt ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setLastAttempt(null);
                            setLastMock(false);
                          }}
                        >
                          修改后重新提交
                        </button>
                      ) : (
                        <button type="button" className="btn btn-primary" onClick={submitAnswer} disabled={submitting || answer.trim().length < 20}>
                          {submitting ? <Spinner /> : <Send size={15} />}
                          {submitting ? "正在阅读你的回答…" : "提交给 AI 反馈"}
                        </button>
                      )}
                    </div>
                    {submitError ? (
                      <div className="notice notice-error" style={{ marginTop: 11 }} role="alert">
                        {submitError}
                      </div>
                    ) : null}
                  </div>
                </article>

                {lastAttempt ? (
                  <section className="panel speaking-result animate-enter" aria-label="口语反馈与参考范文">
                    <div className="speaking-result-head">
                      <div>
                        <p className="section-eyebrow">FEEDBACK & REFERENCE</p>
                        <h2 className="section-title">{lastMock ? "演示反馈（未调用真实 AI）" : "反馈与参考范文"}</h2>
                        <p className="section-subtitle">
                          反馈重点看内容完整性和连贯性。参考范文是固定范文，不要求逐字背诵。
                        </p>
                      </div>
                      <span className="result-saved">
                        <Sparkles size={13} /> 已保存练习记录
                      </span>
                    </div>
                    <SpeakingFeedbackView feedback={lastAttempt.feedback} onCollect={(text, source) => collect(text, source, lastAttempt.id)} />
                    <div className="reference-block">
                      <div className="reference-head">
                        <div>
                          <p className="section-eyebrow">MODEL ANSWER</p>
                          <h3>固定参考范文</h3>
                        </div>
                        <span className="reference-hint">点句子右侧的书签，即可收藏</span>
                      </div>
                      <ReferenceAnswerBlock text={lastAttempt.reference_snapshot || selected.reference_answer} onCollect={(text) => collect(text, "reference", lastAttempt.id)} />
                    </div>
                  </section>
                ) : (
                  <div className="speaking-before panel">
                    <Sparkles size={17} />
                    <p>提交后会显示两部分反馈（内容完整性、连贯性）、1 个亮点、2 条改进建议，以及本题的固定参考范文。</p>
                  </div>
                )}
              </>
            ) : (
              <div className="panel">
                <EmptyState icon={<Mic size={22} />} title="选一道题开始" description="从左侧分类里挑一道最有话想说的题。" />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="history-wrap animate-enter">
          {attempts.length === 0 ? (
            <div className="panel">
              <EmptyState
                icon={<Mic size={22} />}
                title="还没有口语练习记录"
                description="完成一次文字回答后，题目、我的回答、反馈与时间都会保存在这里，可随时回看。"
              >
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab("practice")}>
                  去做第一题
                </button>
              </EmptyState>
            </div>
          ) : (
            <div className="attempt-list">
              {attempts.map((attempt) => (
                <article className="panel attempt-card" key={attempt.id}>
                  <div className="attempt-card-head">
                    <span className="tag tag-clay">{attempt.question_category}</span>
                    <time>{formatZhDateTime(attempt.created_at)}</time>
                    <span className="attempt-score">
                      内容 {attempt.feedback?.content_score ?? "—"}/5 · 连贯 {attempt.feedback?.coherence_score ?? "—"}/5
                    </span>
                  </div>
                  <h3 lang="en">{attempt.question_snapshot}</h3>
                  <p className="attempt-answer-preview" lang="en">
                    {attempt.answer_text.length > 220 ? `${attempt.answer_text.slice(0, 220)}…` : attempt.answer_text}
                  </p>
                  <div className="attempt-card-actions">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHistoryAttempt(attempt)}>
                      查看完整复盘
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => retryAttempt(attempt)}>
                      再练一次 <ArrowUpRight size={13} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      <Modal
        open={historyAttempt !== null}
        onClose={() => setHistoryAttempt(null)}
        title="口语练习复盘"
        description={historyAttempt ? `${historyAttempt.question_category} · ${formatZhDateTime(historyAttempt.created_at)}` : ""}
        wide
        footer={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistoryAttempt(null)}>
              关闭
            </button>
            {historyAttempt ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => retryAttempt(historyAttempt)}>
                再练一次 <ArrowUpRight size={14} />
              </button>
            ) : null}
          </>
        }
      >
        {historyAttempt ? (
          <div className="attempt-review">
            <p className="attempt-review-label">题目</p>
            <h3 lang="en">{historyAttempt.question_snapshot}</h3>
            <p className="attempt-review-label">我的回答</p>
            <blockquote className="attempt-review-answer" lang="en">
              {historyAttempt.answer_text}
            </blockquote>
            <SpeakingFeedbackView
              feedback={historyAttempt.feedback}
              onCollect={(text, source) => {
                setHistoryAttempt(null);
                collect(text, source, historyAttempt.id);
              }}
            />
            <div className="reference-block">
              <div className="reference-head">
                <div>
                  <p className="section-eyebrow">MODEL ANSWER</p>
                  <h3>固定参考范文</h3>
                </div>
              </div>
              <ReferenceAnswerBlock
                text={historyAttempt.reference_snapshot}
                onCollect={(text) => {
                  setHistoryAttempt(null);
                  collect(text, "reference", historyAttempt.id);
                }}
              />
            </div>
          </div>
        ) : null}
      </Modal>

      <ExpressionModal
        open={exprModal !== null}
        onClose={() => setExprModal(null)}
        initialText={exprModal?.text || ""}
        sourceType={exprModal?.source || "reference"}
        sourceAttemptId={exprModal?.attemptId || null}
      />
    </>
  );
}
