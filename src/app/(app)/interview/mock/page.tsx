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
  Trash2,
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
import {
  mockReviewHref,
  mockSessionHref,
  mockSessionHistoryAction,
  mockSessionStatusLabel,
  mockSessionStatusTone,
} from "@/lib/mock-flow";
import { createMockSession, deleteMockSession } from "@/lib/mock-client";
import type { MockSession } from "@/lib/types";

const HISTORY_COLUMNS =
  "id,mode,question_count,status,current_position,started_at,completed_at,total_seconds,created_at";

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
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState("");

  const refreshHistory = useCallback(async () => {
    const { data, error: sessionsError } = await supabase
      .from("mock_sessions")
      .select(HISTORY_COLUMNS)
      .order("started_at", { ascending: false })
      .limit(50);
    if (sessionsError) throw sessionsError;
    setSessions((data || []) as MockSession[]);
  }, [supabase]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setDeleteError("");
    try {
      const [, bRes] = await Promise.all([
        refreshHistory(),
        supabase.from("interview_questions").select("id", { count: "exact", head: true }),
      ]);
      if (bRes.error) throw bRes.error;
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
  }, [refreshHistory, supabase]);

  useEffect(() => {
    load();
  }, [load]);

  async function startMock() {
    if (creating) return;
    setCreating(true);
    setCreateError("");
    try {
      // 静态站没有 API：浏览器直接以当前登录用户抽题并写入 mock_sessions / mock_session_questions。
      const id = await createMockSession({ mode, count });
      router.push(mockSessionHref(id));
    } catch (err) {
      setCreateError(messageOf(err));
      setCreating(false);
    }
  }

  async function removeSession(target: MockSession) {
    if (deletingId) return;
    const confirmed = window.confirm(
      `确定删除这场模拟面试的记录吗？\n${formatZhDateTime(target.started_at)} · ${MOCK_MODES[target.mode].name} · ${target.question_count} 题\n删除后，本场的题目、回答与反馈会一并删除，无法恢复。`,
    );
    if (!confirmed) return;
    setDeletingId(target.id);
    setDeleteError("");
    try {
      await deleteMockSession(target.id);
      setSessions((previous) => previous.filter((item) => item.id !== target.id));
      try {
        // 删除成功后重新拉取历史，补齐 limit 50 被删掉后的空缺。
        await refreshHistory();
      } catch (refreshError) {
        setDeleteError(`记录已删除，但刷新历史列表失败：${messageOf(refreshError)}`);
      }
    } catch (err) {
      setDeleteError(`删除失败：${messageOf(err)}`);
    } finally {
      setDeletingId(null);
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
                  <small>超出建议时长只显示提醒，不强制提交或结束。计时按当前浏览器时间计算；离开后回来，会按已保存的时间戳接着累计。</small>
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
                <p className="section-subtitle">已完成、进行中和已终止的模拟都保留在这里。已终止的记录可删除；回看时，重点看追问里的卡点。</p>
              </div>
              <span className="mock-history-icon">
                <History size={18} />
              </span>
            </div>
            {deleteError ? (
              <div className="notice notice-error" style={{ marginBottom: 12 }} role="alert">
                {deleteError}
              </div>
            ) : null}
            {sessions.length === 0 ? (
              <div className="mock-history-empty">
                <p>还没有模拟记录。完成第一场之后，这里会留下每一道题、每一轮追问和 AI 的反馈。</p>
              </div>
            ) : (
              <div className="mock-history-list">
                {sessions.map((s) => {
                  const completed = s.status === "completed";
                  const historyAction = mockSessionHistoryAction(s.status);
                  const canOpen = historyAction !== "none";
                  const statusTone = mockSessionStatusTone(s.status);
                  const deletingThis = deletingId === s.id;
                  const href = completed ? mockReviewHref(s.id) : mockSessionHref(s.id);
                  const rowBody = (
                    <>
                      <span className={`history-mode-icon ${s.mode}`}>
                        {s.mode === "gentle" ? <Heart size={15} /> : <Flame size={15} />}
                      </span>
                      <div className="history-row-main">
                        <div className="history-row-title">
                          <strong>{formatZhDateTime(s.started_at)}</strong>
                          <span
                            className={`mock-status ${statusTone}`}
                            style={
                              statusTone === "abandoned"
                                ? { background: "rgba(100, 116, 139, 0.14)", color: "#475569" }
                                : undefined
                            }
                          >
                            {mockSessionStatusLabel(s.status)}
                          </span>
                        </div>
                        <p>
                          {MOCK_MODES[s.mode].name} · {s.question_count} 题
                          {completed && s.total_seconds != null
                            ? ` · 总用时 ${formatDurationText(s.total_seconds)}`
                            : s.status === "abandoned"
                              ? ` · 终止于第 ${Math.min(s.question_count, s.current_position + 1)} 题${s.total_seconds != null ? ` · 用时 ${formatDurationText(s.total_seconds)}` : ""}`
                              : ` · 当前第 ${Math.min(s.question_count, s.current_position + 1)} 题`}
                        </p>
                      </div>
                      {canOpen ? (
                        <span className="history-row-cta">
                          {historyAction === "review" ? "查看复盘" : "继续作答"} <ChevronRight size={15} />
                        </span>
                      ) : null}
                    </>
                  );
                  return (
                    <div key={s.id} className="mock-history-row">
                      {canOpen ? (
                        <Link
                          href={href}
                          style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}
                        >
                          {rowBody}
                        </Link>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
                          {rowBody}
                        </div>
                      )}
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => removeSession(s)}
                        disabled={deletingId !== null}
                        title="删除这场模拟记录"
                        aria-label={`删除 ${formatZhDateTime(s.started_at)} 的模拟记录`}
                      >
                        {deletingThis ? <Spinner /> : <Trash2 size={13} />}
                        {deletingThis ? "删除中…" : "删除记录"}
                      </button>
                    </div>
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
