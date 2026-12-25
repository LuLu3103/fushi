"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ChevronRight,
  Flame,
  Heart,
  History,
  ListChecks,
  Play,
  Timer,
} from "lucide-react";
import { Notice, PageHeader, Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import {
  DEFAULT_MOCK_QUESTIONS,
  MAX_MOCK_QUESTIONS,
  MIN_MOCK_QUESTIONS,
  MOCK_MODES,
  MOCK_TIME_LIMITS,
  type MockMode,
} from "@/lib/constants";
import { formatDurationText, formatZhDateTime } from "@/lib/study";
import type { MockSession } from "@/lib/types";

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

export default function MockHomePage() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [sessions, setSessions] = useState<MockSession[]>([]);
  const [bankCount, setBankCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<MockMode>("gentle");
  const [count, setCount] = useState<number>(DEFAULT_MOCK_QUESTIONS);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [sRes, bRes] = await Promise.all([
        supabase.from("mock_sessions").select("id,mode,question_count,status,current_position,started_at,completed_at,total_seconds,created_at").order("started_at", { ascending: false }).limit(50),
        supabase.from("interview_questions").select("id", { count: "exact", head: true }),
      ]);
      const firstError = sRes.error || bRes.error;
      if (firstError) throw firstError;
      setSessions((sRes.data || []) as MockSession[]);
      const available = bRes.count || 0;
      setBankCount(available);
      if (available > 0 && available < DEFAULT_MOCK_QUESTIONS) {
        setCount(Math.max(MIN_MOCK_QUESTIONS, Math.min(MAX_MOCK_QUESTIONS, available)));
      }
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load]);

  async function startMock() {
    if (creating) return;
    setCreating(true);
    setCreateError("");
    try {
      const response = await fetch("/api/mock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, count }),
      });
      const data = (await response.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!response.ok || !data.id) throw new Error(data.error || "创建模拟面试失败，请稍后重试。");
      router.push(`/interview/mock/${data.id}`);
    } catch (err) {
      setCreateError(messageOf(err));
      setCreating(false);
    }
  }

  const modeMeta = MOCK_MODES[mode];
  const notEnough = bankCount !== null && bankCount < MIN_MOCK_QUESTIONS;

  return (
    <>
      <PageHeader
        kicker="MOCK INTERVIEW · 面试模拟"
        title="在计时里，把知识讲成自己的话。"
        description="随机抽题，逐题作答；每道题的主答后接受 3 轮追问。思考、作答、总用时都会被记录，超时只提醒，不强制终止。"
        actions={
          <Link href="/interview" className="btn btn-secondary btn-sm">
            <ListChecks size={14} /> 回到刷题
          </Link>
        }
      />

      {loading ? (
        <div className="panel">
          <div className="loading-block" role="status" aria-live="polite">
            <Spinner className="spinner-dark" /> <span>正在加载模拟面试设置与历史…</span>
          </div>
        </div>
      ) : error ? (
        <div className="panel" style={{ padding: 18 }}>
          <Notice tone="error">
            <div>
              <strong>加载失败：</strong>
              {error}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={load}>
                重试
              </button>
            </div>
          </Notice>
        </div>
      ) : (
        <>
          <section className="mock-setup panel animate-enter">
            <div className="mock-setup-head">
              <div>
                <p className="section-eyebrow">SET YOUR ROOM</p>
                <h2 className="section-title">设置这一场模拟</h2>
                <p className="section-subtitle">选择让你有一点紧张、但不至于被吓退的难度。开始后计时会一直走，可以先熟悉流程。</p>
              </div>
              <span className="mock-bank-badge">
                <ListChecks size={14} /> 题库 {bankCount ?? "—"} 题
              </span>
            </div>

            {notEnough ? (
              <div className="notice notice-error" style={{ marginBottom: 16 }}>
                题库只有 {bankCount ?? 0} 道题，至少需要 {MIN_MOCK_QUESTIONS} 道才能开始模拟。请先导入题库或调整题库数量。
              </div>
            ) : null}

            <div className="mock-setup-grid">
              <div className="mock-config">
                <div className="mock-field">
                  <p className="mock-field-label">
                    <b>01</b> 选择追问模式
                  </p>
                  <div className="mode-grid" role="radiogroup" aria-label="追问模式">
                    {(Object.keys(MOCK_MODES) as MockMode[]).map((key) => {
                      const m = MOCK_MODES[key];
                      const Icon = key === "gentle" ? Heart : Flame;
                      const active = mode === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`mode-card ${key} ${active ? "active" : ""}`}
                          onClick={() => setMode(key)}
                        >
                          <span className="mode-card-icon">
                            <Icon size={18} />
                          </span>
                          <span className="mode-card-body">
                            <strong>{m.name}</strong>
                            <small>{m.short}</small>
                            <span>{m.description}</span>
                            <em>{m.example}</em>
                          </span>
                          <span className="mode-radio" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mock-field">
                  <p className="mock-field-label">
                    <b>02</b> 选择题数
                  </p>
                  <div className="count-picker" role="group" aria-label="选择题数">
                    {Array.from({ length: MAX_MOCK_QUESTIONS - MIN_MOCK_QUESTIONS + 1 }, (_, i) => MIN_MOCK_QUESTIONS + i).map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`count-option ${count === n ? "active" : ""}`}
                        aria-pressed={count === n}
                        onClick={() => setCount(n)}
                        disabled={bankCount !== null && n > bankCount}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                  <p className="hint">
                    默认 5 题，可选 3–10 题。{count === DEFAULT_MOCK_QUESTIONS ? "当前是推荐的默认设置。" : `当前选择 ${count} 题。`}
                  </p>
                </div>
              </div>

              <aside className="mock-brief">
                <p className="mock-brief-title">这一场会怎样进行</p>
                <ol className="mock-flow">
                  <li>
                    <span>1</span>
                    <div><strong>随机抽题</strong><small>从不重复的题库中抽取 {count} 题，逐题展示</small></div>
                  </li>
                  <li>
                    <span>2</span>
                    <div><strong>思考后作答</strong><small>主答先思考，再开始作答；两种时间分开记录</small></div>
                  </li>
                  <li>
                    <span>3</span>
                    <div><strong>连续 3 轮追问</strong><small>每次主答后，AI 接住你的回答继续问</small></div>
                  </li>
                  <li>
                    <span>4</span>
                    <div><strong>收束并复盘</strong><small>每一轮反馈和整题改进点都会保存</small></div>
                  </li>
                </ol>
                <div className="mock-limits">
                  <p><Timer size={13} /> 计时规则</p>
                  <span>主答：思考 {MOCK_TIME_LIMITS.mainThinking}s / 作答 {MOCK_TIME_LIMITS.mainAnswering}s</span>
                  <span>追问：思考 {MOCK_TIME_LIMITS.followupThinking}s / 作答 {MOCK_TIME_LIMITS.followupAnswering}s</span>
                  <small>超出建议时长只显示提醒，不强制提交或结束。离开页面后计时继续，可以回来接着答。</small>
                </div>
              </aside>
            </div>

            {createError ? (
              <Notice tone="error" className="mock-create-error">
                {createError}
              </Notice>
            ) : null}

            <div className="mock-start-row">
              <div className="mock-chosen">
                <span className={`mini-mode ${mode}`}>{modeMeta.name}</span>
                <strong>{count} 题</strong>
                <small>· 预计 {count * 4}–{count * 7} 分钟，取决于你的回答</small>
              </div>
              <button type="button" className="btn btn-primary btn-lg" onClick={startMock} disabled={creating || notEnough || loading || bankCount === null}>
                {creating ? <Spinner /> : <Play size={16} fill="currentColor" />}
                {creating ? "正在布置考场…" : "开始模拟面试"}
                {!creating ? <ArrowRight size={16} /> : null}
              </button>
            </div>
          </section>

          <section className="mock-history panel animate-enter-delay">
            <div className="section-head">
              <div>
                <p className="section-eyebrow">PAST SESSIONS</p>
                <h2 className="section-title">历史模拟记录</h2>
                <p className="section-subtitle">已完成和进行中的模拟都保留在这里。回看时，重点看追问里的卡点。</p>
              </div>
              <span className="mock-history-icon">
                <History size={18} />
              </span>
            </div>
            {sessions.length === 0 ? (
              <div className="mock-history-empty">
                <p>还没有模拟记录。完成第一场之后，这里会留下每一道题、每一轮追问和 AI 的反馈。</p>
              </div>
            ) : (
              <div className="mock-history-list">
                {sessions.map((s) => {
                  const completed = s.status === "completed";
                  const href = completed ? `/interview/mock/${s.id}/review` : `/interview/mock/${s.id}`;
                  return (
                    <Link key={s.id} href={href} className="mock-history-row">
                      <span className={`history-mode-icon ${s.mode}`}>
                        {s.mode === "gentle" ? <Heart size={15} /> : <Flame size={15} />}
                      </span>
                      <div className="history-row-main">
                        <div className="history-row-title">
                          <strong>{formatZhDateTime(s.started_at)}</strong>
                          <span className={`mock-status ${completed ? "completed" : "progress"}`}>{completed ? "已完成" : "进行中"}</span>
                        </div>
                        <p>
                          {MOCK_MODES[s.mode].name} · {s.question_count} 题
                          {completed && s.total_seconds != null ? ` · 总用时 ${formatDurationText(s.total_seconds)}` : ` · 当前第 ${Math.min(s.question_count, s.current_position + 1)} 题`}
                        </p>
                      </div>
                      <span className="history-row-cta">
                        {completed ? "查看复盘" : "继续作答"} <ChevronRight size={15} />
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
