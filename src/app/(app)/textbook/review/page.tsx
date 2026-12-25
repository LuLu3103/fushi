"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, Check, HelpCircle, Layers, RotateCw, X } from "lucide-react";
import Markdown from "@/components/Markdown";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { REVIEW_RESULTS, type ReviewResult } from "@/lib/constants";
import { shanghaiDate } from "@/lib/study";

type DueCard = {
  id: string;
  title: string;
  contentMd: string;
  sectionId: string;
  groupTitle: string | null;
  sectionTitle: string;
  chapterTitle: string;
  pageStart: number | null;
  pageEnd: number | null;
  lastResult: string | null;
  lastReviewedAt: string | null;
  reviewCount: number;
  createdAt: string;
};

function unwrap<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

export default function FlashcardReviewPage() {
  const supabase = useMemo(() => createClient(), []);
  const [today, setToday] = useState("");
  const [queue, setQueue] = useState<DueCard[]>([]);
  const [totalCards, setTotalCards] = useState(0);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [flipped, setFlipped] = useState(false);
  const [marking, setMarking] = useState<ReviewResult | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const nowToday = shanghaiDate(new Date());
    setToday(nowToday);
    try {
      const [dueRes, totalRes, reviewedRes] = await Promise.all([
        supabase
          .from("flashcards")
          .select(
            "card_id,next_review_date,last_result,last_reviewed_at,review_count,created_at,textbook_cards(id,title,content_md,section_id,group_title,page_start,page_end,textbook_sections(title,textbook_chapters(title)))",
          )
          .lte("next_review_date", nowToday)
          .order("last_reviewed_at", { ascending: true, nullsFirst: true })
          .order("created_at", { ascending: true })
          .limit(500),
        supabase.from("flashcards").select("card_id", { count: "exact", head: true }),
        supabase.from("flashcard_reviews").select("id", { count: "exact", head: true }).eq("review_date", nowToday),
      ]);
      const firstError = dueRes.error || totalRes.error || reviewedRes.error;
      if (firstError) throw firstError;

      const mapped: DueCard[] = [];
      for (const row of (dueRes.data || []) as Record<string, unknown>[]) {
        const card = unwrap(row.textbook_cards as Record<string, unknown> | Record<string, unknown>[] | null);
        if (!card) continue;
        const section = unwrap(card.textbook_sections as Record<string, unknown> | Record<string, unknown>[] | null);
        const chapter = unwrap(section?.textbook_chapters as Record<string, unknown> | Record<string, unknown>[] | null);
        mapped.push({
          id: String(card.id),
          title: String(card.title || "未命名知识点"),
          contentMd: String(card.content_md || ""),
          sectionId: String(card.section_id || ""),
          groupTitle: card.group_title ? String(card.group_title) : null,
          sectionTitle: String(section?.title || ""),
          chapterTitle: String(chapter?.title || ""),
          pageStart: card.page_start == null ? null : Number(card.page_start),
          pageEnd: card.page_end == null ? null : Number(card.page_end),
          lastResult: row.last_result ? String(row.last_result) : null,
          lastReviewedAt: row.last_reviewed_at ? String(row.last_reviewed_at) : null,
          reviewCount: Number(row.review_count || 0),
          createdAt: String(row.created_at || ""),
        });
      }
      setQueue(mapped);
      setFlipped(false);
      setTotalCards(totalRes.count || 0);
      setReviewedCount(reviewedRes.count || 0);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load, tick]);

  async function mark(result: ReviewResult) {
    if (marking || queue.length === 0) return;
    const current = queue[0];
    setMarking(result);
    try {
      const { error: rpcError } = await supabase.rpc("review_flashcard", {
        p_card_id: current.id,
        p_result: result,
      });
      if (rpcError) throw rpcError;
      setReviewedCount((v) => v + 1);
      if (result === "unknown") {
        setQueue((prev) => {
          if (!prev.length) return prev;
          const [first, ...rest] = prev;
          return [...rest, { ...first, lastResult: "unknown", lastReviewedAt: new Date().toISOString(), reviewCount: first.reviewCount + 1 }];
        });
        notifyToast("已放到今天队尾，稍后还会再见一次。", "info");
      } else {
        setQueue((prev) => prev.slice(1));
        notifyToast(result === "known" ? "记下了，3 天后复习。" : "记下了，1 天后复习。", "success");
      }
      setFlipped(false);
    } catch (err) {
      notifyToast(`复习结果没有保存：${errorMessage(err)}`, "error");
    } finally {
      setMarking(null);
    }
  }

  const current = queue[0];
  const progress = reviewedCount + queue.length > 0 ? Math.min(100, Math.round((reviewedCount / (reviewedCount + queue.length)) * 100)) : 100;

  return (
    <>
      <PageHeader
        kicker="SPACED REVIEW · 闪卡复习"
        title="把“看过”，变成“讲得出”。"
        description="正面是知识点标题，背面是原书正文。标记“会”3 天后复习，“模糊”1 天后复习，“不会”留在今天队尾再出现一次。"
        actions={
          <>
            <span className="review-count-pill">
              <Layers size={14} /> 今日剩余 <strong>{loading ? "…" : queue.length}</strong> 张
            </span>
            <Link href="/textbook" className="btn btn-secondary btn-sm">
              <BookOpen size={14} /> 回教材选卡
            </Link>
          </>
        }
      />

      {loading ? (
        <div className="panel">
          <LoadingBlock label="正在整理今天的复习队列…" />
        </div>
      ) : error ? (
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>读取闪卡队列失败：</strong>
              {error}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setTick((v) => v + 1)}>
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : !current ? (
        <div className="panel review-empty animate-enter">
          <EmptyState
            icon={<Layers size={23} />}
            title={totalCards === 0 ? "还没有闪卡" : reviewedCount > 0 ? "今天的闪卡队列清空了" : "今天没有到期的闪卡"}
            description={
              totalCards === 0
                ? "去教材阅读页，在任意知识卡上点击“加入闪卡”，它就会自动进入今天的复习队列。"
                : reviewedCount > 0
                  ? `今天一共完成了 ${reviewedCount} 次回忆。标记“会”的卡会在 3 天后回来，“模糊”的卡明天回来。`
                  : "新加入的闪卡当天进入队列。今天可以先去教材里选几张真正想记住的重点。"
            }
          >
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
              <Link href="/textbook" className="btn btn-primary btn-sm">
                <BookOpen size={14} /> 去教材选卡
              </Link>
              {reviewedCount > 0 ? (
                <Link href="/dashboard" className="btn btn-secondary btn-sm">
                  回今日首页
                </Link>
              ) : null}
            </div>
          </EmptyState>
        </div>
      ) : (
        <div className="review-shell animate-enter">
          <div className="review-status panel">
            <div className="review-status-numbers">
              <div>
                <span>待复习</span>
                <strong>
                  {queue.length}
                  <small> 张</small>
                </strong>
              </div>
              <div>
                <span>今日已复习</span>
                <strong>
                  {reviewedCount}
                  <small> 次</small>
                </strong>
              </div>
            </div>
            <div className="review-progress">
              <div className="review-progress-label">
                <span>今天的回忆进度</span>
                <span>{progress}%</span>
              </div>
              <div className="review-progress-track" aria-hidden="true">
                <span style={{ width: `${progress}%` }} />
              </div>
            </div>
          </div>

          <article className={`review-card panel ${flipped ? "is-flipped" : ""}`}>
            <div className="review-card-top">
              <span className="tag tag-clay">知识闪卡</span>
              <span className="review-source">
                {current.chapterTitle} · {current.sectionTitle}
              </span>
              <span className="review-times">已复习 {current.reviewCount} 次</span>
            </div>

            {!flipped ? (
              <div className="review-front">
                <p className="review-group">{current.groupTitle || "教材知识点"}</p>
                <h2>{current.title}</h2>
                <p className="review-front-hint">
                  {current.contentMd
                    ? "先不急着翻面。试着用自己的话讲清楚：它是什么、为什么重要、边界在哪里。"
                    : "这一张卡的原书正文以图表为主，翻面会提示你回看 PDF。"}
                </p>
                <button type="button" className="btn btn-primary btn-lg" onClick={() => setFlipped(true)}>
                  <RotateCw size={16} /> 翻面查看正文
                </button>
              </div>
            ) : (
              <div className="review-back">
                <div className="review-answer-head">
                  <h2>{current.title}</h2>
                  <span>
                    原书 p.{current.pageStart || "?"}
                    {current.pageEnd && current.pageStart && current.pageEnd !== current.pageStart ? `–${current.pageEnd}` : ""}
                  </span>
                </div>
                <div className="review-answer-scroll">
                  {current.contentMd ? (
                    <Markdown>{current.contentMd}</Markdown>
                  ) : (
                    <div className="notice">原书此处以图表或图片为主，正文未识别。请回教材阅读页，打开本章 PDF 参考。</div>
                  )}
                </div>

                <div className="review-rate-zone">
                  <p>合上答案，再诚实地问自己一次：刚才记得怎么样？</p>
                  <div className="review-rate-grid" role="group" aria-label="选择记忆程度">
                    {(Object.keys(REVIEW_RESULTS) as ReviewResult[]).map((result) => {
                      const meta = REVIEW_RESULTS[result];
                      const Icon = result === "known" ? Check : result === "fuzzy" ? HelpCircle : X;
                      return (
                        <button
                          key={result}
                          type="button"
                          className={`review-rate-btn rate-${result}`}
                          onClick={() => mark(result)}
                          disabled={marking !== null}
                        >
                          <span className="rate-icon">{marking === result ? <Spinner className="spinner-dark" /> : <Icon size={17} />}</span>
                          <span>
                            <strong>{meta.label}</strong>
                            <small>{meta.nextLabel}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="review-rate-footnote">不会的卡会留在今天队尾，稍后再出现一次；不强制你一次就记住。</p>
                </div>
              </div>
            )}
          </article>
          <p className="review-disclaimer">复习间隔按自然日计算（中国标准时间）。今天 = {today}。</p>
        </div>
      )}
    </>
  );
}
