"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpen, Clock, MessageSquare, RotateCcw, Sparkles, Timer, Trash2 } from "lucide-react";
import Markdown from "@/components/Markdown";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner, Tag } from "@/components/ui";
import { DIFFICULTY_LABELS, MOCK_MODES, MOCK_TOTAL_QUESTION_LIMIT } from "@/lib/constants";
import { mockSessionHref } from "@/lib/mock-flow";
import { deleteMockSession, loadMockSession } from "@/lib/mock-client";
import { formatDuration, formatDurationText, formatZhDateTime } from "@/lib/study";
import type { FollowupItem, MockSession, MockSessionQuestion } from "@/lib/types";

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

function Paragraphs({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).filter(Boolean).map((part, idx) => (
        <p key={idx} style={{ whiteSpace: "pre-wrap" }}>
          {part}
        </p>
      ))}
    </>
  );
}

function MockReviewContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sessionId = (searchParams?.get("id") || "").trim();
  const [session, setSession] = useState<MockSession | null>(null);
  const [questions, setQuestions] = useState<MockSessionQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setDeleteError("");
    try {
      const loaded = await loadMockSession(sessionId);
      setSession(loaded.session);
      setQuestions(loaded.questions);
    } catch (err) {
      setSession(null);
      setQuestions([]);
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  async function removeSession() {
    if (!session || deleting) return;
    const confirmed = window.confirm(
      `确定删除这场模拟面试的记录吗？\n${formatZhDateTime(session.started_at)} · ${MOCK_MODES[session.mode].name} · ${session.question_count} 题\n删除后，本场的题目、回答与反馈会一并删除，无法恢复。`,
    );
    if (!confirmed) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await deleteMockSession(session.id);
      router.replace("/interview/mock/");
    } catch (err) {
      setDeleteError(messageOf(err));
      setDeleting(false);
    }
  }

  useEffect(() => {
    load();
  }, [load, tick]);

  const stats = useMemo(() => {
    let rounds = 0;
    let points = 0;
    let totalThink = 0;
    let totalAnswer = 0;
    for (const q of questions) {
      rounds += (q.followups || []).filter((f) => Boolean(f.answer)).length;
      points += (q.improvement_points || []).length;
      totalThink += q.thinking_seconds || 0;
      totalAnswer += q.answering_seconds || 0;
    }
    return { rounds, points, totalThink, totalAnswer };
  }, [questions]);

  if (loading) {
    return (
      <>
        <PageHeader kicker="MOCK REVIEW · 模拟复盘" title="正在整理这一场的记录…" />
        <div className="panel">
          <LoadingBlock label="正在加载复盘内容…" />
        </div>
      </>
    );
  }

  if (error || !session) {
    return (
      <>
        <PageHeader kicker="MOCK REVIEW · 模拟复盘" title="暂时找不到这一场复盘。" />
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>读取复盘失败：</strong>
              {error || "没有找到这次模拟记录。"}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setTick((v) => v + 1)}>
                重试
              </button>
              <Link href="/interview/mock" className="btn btn-ghost btn-sm" style={{ marginLeft: 6 }}>
                回到模拟首页
              </Link>
            </div>
          </InlineError>
        </div>
      </>
    );
  }

  if (session.status !== "completed") {
    if (session.status === "abandoned") {
      return (
        <>
          <PageHeader
            kicker="MOCK REVIEW · 模拟复盘"
            title="这一场已终止。"
            description="已终止的模拟不会生成复盘，可以回到历史记录重新开始一场。"
          />
          <div className="panel">
            <EmptyState
              icon={<Clock size={22} />}
              title="本场模拟已终止"
              description="这场模拟在完成前被终止，没有可回看的复盘；如需清理，可以删除本场记录。"
            >
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 10 }}>
                <Link href="/interview/mock/" className="btn btn-primary btn-sm">
                  回到历史记录
                </Link>
                <button type="button" className="btn btn-danger btn-sm" onClick={removeSession} disabled={deleting}>
                  {deleting ? <Spinner /> : <Trash2 size={14} />}
                  {deleting ? "正在删除…" : "删除本场记录"}
                </button>
              </div>
            </EmptyState>
            {deleteError ? (
              <div className="notice notice-error" role="alert" style={{ marginTop: 14 }}>
                <strong>删除失败：</strong>
                {deleteError}
              </div>
            ) : null}
          </div>
        </>
      );
    }
    return (
      <>
        <PageHeader kicker="MOCK REVIEW · 模拟复盘" title="这一场还没有结束。" description="完成最后一题的收束并进入复盘后，这里才会生成完整记录。" />
        <div className="panel">
          <EmptyState icon={<Clock size={22} />} title="复盘尚未生成" description="你可以先回到考场继续作答；已经用掉的时间会保留。">
            <Link href={mockSessionHref(session.id)} className="btn btn-primary btn-sm">
              回到考场继续
            </Link>
          </EmptyState>
        </div>
      </>
    );
  }

  const totalSeconds = session.total_seconds ?? Math.max(0, Math.floor((new Date(session.completed_at || session.started_at).getTime() - new Date(session.started_at).getTime()) / 1000));

  return (
    <>
      <PageHeader
        kicker="MOCK REVIEW · 模拟复盘"
        title="复盘不是打分，是把下一次说清楚。"
        description="回看你的主答、3 轮追问与每一轮 AI 反馈。留意自己卡在哪一步：是概念边界、证据，还是表达结构。"
        actions={
          <>
            <Link href="/interview/mock" className="btn btn-secondary btn-sm">
              <ArrowLeft size={14} /> 历史记录
            </Link>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={removeSession}
              disabled={deleting}
              title="删除后无法恢复"
            >
              {deleting ? <Spinner /> : <Trash2 size={14} />}
              {deleting ? "正在删除…" : "删除本场记录"}
            </button>
            <Link href="/interview/mock" className="btn btn-primary btn-sm">
              <RotateCcw size={14} /> 再来一场
            </Link>
          </>
        }
      />

      {deleteError ? (
        <div className="notice notice-error" role="alert" style={{ marginBottom: 14 }}>
          <strong>删除失败：</strong>
          {deleteError}
        </div>
      ) : null}

      {questions.length === 0 ? (
        <div className="panel">
          <EmptyState icon={<MessageSquare size={22} />} title="这一场没有题目记录" description="请返回模拟首页重新开始一场。" />
        </div>
      ) : (
        <>
          <section className="panel mock-review-summary animate-enter">
            <div className="review-summary-main">
              <p className="section-eyebrow">SESSION SUMMARY</p>
              <div className="review-summary-title">
                <h2>{MOCK_MODES[session.mode].name}</h2>
                <span className={`mini-mode ${session.mode}`}>{session.question_count} 题</span>
              </div>
              <p className="review-summary-date">{formatZhDateTime(session.started_at)} 开始 · {session.completed_at ? formatZhDateTime(session.completed_at) : "—"} 完成</p>
            </div>
            <div className="review-summary-stat">
              <span><Timer size={14} /> 本场总用时</span>
              <strong>{formatDuration(totalSeconds)}</strong>
              <small>{formatDurationText(totalSeconds)}</small>
            </div>
            <div className="review-summary-stat">
              <span><Sparkles size={14} /> 完成追问</span>
              <strong>{stats.rounds}</strong>
              <small>共 {session.question_count * MOCK_TOTAL_QUESTION_LIMIT} 轮 · 每题最多 {MOCK_TOTAL_QUESTION_LIMIT} 轮</small>
            </div>
            <div className="review-summary-stat">
              <span><Clock size={14} /> 思考 / 作答</span>
              <strong className="small-stat">{formatDuration(stats.totalThink)} / {formatDuration(stats.totalAnswer)}</strong>
              <small>所有题目的累计用时</small>
            </div>
          </section>

          <div className="mock-review-list animate-enter-delay">
            {questions.map((q, index) => {
              const followups = [...(q.followups || [])].sort((a, b) => a.round - b.round) as FollowupItem[];
              return (
                <article className="panel mock-review-question" key={q.id}>
                  <header className="review-question-head">
                    <span className="review-question-index">{String(index + 1).padStart(2, "0")}</span>
                    <div className="review-question-title">
                      <div className="review-question-tags">
                        <Tag tone="clay">{q.category}</Tag>
                        <Tag tone="muted">{DIFFICULTY_LABELS[q.difficulty] || "基础"}</Tag>
                      </div>
                      <h2>{q.question}</h2>
                      <p className="review-time-caption">
                        <Clock size={13} /> 本题思考 {formatDurationText(q.thinking_seconds || 0)} · 作答 {formatDurationText(q.answering_seconds || 0)}
                      </p>
                    </div>
                  </header>

                  <section className="review-answer-section">
                    <div className="review-section-label">
                      <span>我的主答</span>
                    </div>
                    {q.main_answer ? (
                      <div className="review-my-answer"><Paragraphs text={q.main_answer} /></div>
                    ) : (
                      <p className="hint">没有保存到主答。</p>
                    )}
                    {q.main_feedback ? (
                      <div className="mock-feedback-bubble">
                        <span>AI 反馈 · 主答</span>
                        <p>{q.main_feedback}</p>
                      </div>
                    ) : null}
                  </section>

                  <section className="review-followups">
                    {followups.length === 0 ? (
                      <div className="notice notice-error">这一题没有保存追问记录，可能当时的请求没有完成。</div>
                    ) : (
                      followups.map((f) => (
                        <div className="review-followup-round" key={f.round}>
                          <div className="review-round-label">
                            <span><MessageSquare size={13} /> 追问 {f.round} / {MOCK_TOTAL_QUESTION_LIMIT}</span>
                            <i className={f.answer ? "answered" : ""}>{f.answer ? "已回答" : "未回答"}</i>
                          </div>
                          <p className="review-followup-prompt">{f.prompt}</p>
                          {f.answer ? (
                            <div className="review-my-answer">
                              <span className="review-inline-label">我的回答</span>
                              <Paragraphs text={f.answer} />
                            </div>
                          ) : (
                            <p className="hint">这一轮没有作答记录。</p>
                          )}
                          {f.feedback ? (
                            <div className="mock-feedback-bubble">
                              <span>AI 反馈 · 追问 {f.round}</span>
                              <p>{f.feedback}</p>
                            </div>
                          ) : (
                            <p className="hint">这一轮没有 AI 反馈。</p>
                          )}
                        </div>
                      ))
                    )}
                  </section>

                  {(q.closing_feedback || (q.improvement_points || []).length) ? (
                    <section className="review-closing-section">
                      <div className="review-closing-grid">
                        <div className="review-closing-card">
                          <p className="section-eyebrow">CLOSING FEEDBACK</p>
                          <h3>整题收束</h3>
                          {q.closing_feedback ? <Paragraphs text={q.closing_feedback} /> : <p className="hint">没有保存收束反馈。</p>}
                        </div>
                        <div className="review-points-card">
                          <p className="section-eyebrow">WHAT TO CARRY FORWARD</p>
                          <h3>下次可以改进的地方</h3>
                          {(q.improvement_points || []).length ? (
                            <ul>
                              {(q.improvement_points || []).map((point, idx) => (
                                <li key={idx}><span>{idx + 1}</span><p>{point}</p></li>
                              ))}
                            </ul>
                          ) : (
                            <p className="hint">这一题没有保存改进点。</p>
                          )}
                        </div>
                      </div>
                    </section>
                  ) : null}

                  <details className="review-reference-details">
                    <summary>
                      <span><BookOpen size={15} /> 参考答案与关键词</span>
                      <small>对照时重点看思路，不必逐字一致</small>
                    </summary>
                    <div className="review-reference-body">
                      {q.reference_answer ? <Markdown>{q.reference_answer}</Markdown> : <p className="hint">这道题没有保存参考答案。</p>}
                      {(q.keywords || []).length ? (
                        <div className="detail-keywords">
                          <span>关键词</span>
                          <div>{q.keywords.map((k) => <Tag key={k} tone="amber">{k}</Tag>)}</div>
                        </div>
                      ) : null}
                    </div>
                  </details>
                </article>
              );
            })}
          </div>

          <div className="panel mock-review-next animate-enter">
            <div>
              <p className="section-eyebrow">ONE MORE ROUND?</p>
              <h2>把这次复盘里最想改的一点，带进下一场。</h2>
              <p>可以从同一题库再来一场，也可以先回教材或错题本把那个卡点补上。</p>
            </div>
            <Link href="/interview/mock" className="btn btn-primary btn-lg">
              <RotateCcw size={16} /> 再来一场模拟
            </Link>
          </div>
        </>
      )}
    </>
  );
}

/** 静态导出时的骨架屏；useSearchParams 需要 Suspense 边界。 */
export default function MockReviewPage() {
  return (
    <Suspense
      fallback={
        <>
          <PageHeader kicker="MOCK REVIEW · 模拟复盘" title="正在整理这一场的记录…" />
          <div className="panel">
            <LoadingBlock label="正在加载复盘内容…" />
          </div>
        </>
      }
    >
      <MockReviewContent />
    </Suspense>
  );
}
