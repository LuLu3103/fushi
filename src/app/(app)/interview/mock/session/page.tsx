"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleStop,
  Clock,
  Flame,
  Heart,
  Play,
  Send,
  Sparkles,
  Timer,
} from "lucide-react";
import { InlineError, LoadingBlock, Notice, PageHeader, Spinner, Tag } from "@/components/ui";
import { getAIConfigStatus } from "@/lib/client-ai";
import {
  DIFFICULTY_LABELS,
  MOCK_MODES,
  MOCK_TIME_LIMITS,
  MOCK_TOTAL_QUESTION_LIMIT,
} from "@/lib/constants";
import { mockReviewHref } from "@/lib/mock-flow";
import {
  abandonMockSession,
  isMockAIConfigMissing,
  loadMockSession,
  performMockAction,
  type MockActionResult,
} from "@/lib/mock-client";
import { formatDuration } from "@/lib/study";
import type { FollowupItem, MockSession, MockSessionQuestion } from "@/lib/types";

const PHASE_LABEL: Record<string, string> = {
  pending: "等待中",
  main_thinking: "主答 · 思考中",
  main_answering: "主答 · 作答中",
  followup_thinking: "追问 · 思考中",
  followup_answering: "追问 · 作答中",
  completed: "本题已完成",
};

type RoomAction = "begin_answer" | "submit_main" | "submit_followup" | "advance";

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

function phaseLimit(phase: string): number {
  if (phase === "main_thinking") return MOCK_TIME_LIMITS.mainThinking;
  if (phase === "main_answering") return MOCK_TIME_LIMITS.mainAnswering;
  if (phase === "followup_thinking") return MOCK_TIME_LIMITS.followupThinking;
  if (phase === "followup_answering") return MOCK_TIME_LIMITS.followupAnswering;
  return 0;
}

function MockSessionRoom() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sessionId = (searchParams?.get("id") || "").trim();

  const [session, setSession] = useState<MockSession | null>(null);
  const [questions, setQuestions] = useState<MockSessionQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionNeedsSettings, setActionNeedsSettings] = useState(false);
  const [terminateError, setTerminateError] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());
  const [answerText, setAnswerText] = useState("");
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  // 同一标签页内的同步在途锁：state 更新前的连点不会发出第二个 AI 请求。
  const busyRef = useRef(false);

  const refresh = useCallback(
    async (showLoading: boolean) => {
      if (showLoading) setLoading(true);
      let redirecting = false;
      try {
        const loaded = await loadMockSession(sessionId);
        if (loaded.session.status === "completed") {
          redirecting = true;
          router.replace(mockReviewHref(sessionId));
          return;
        }
        setSession(loaded.session);
        setQuestions(loaded.questions);
        setError("");
        setActionError("");
        setActionNeedsSettings(false);
        setTerminateError("");
      } catch (err) {
        setError(messageOf(err));
      } finally {
        if (showLoading && !redirecting) setLoading(false);
      }
    },
    [router, sessionId],
  );

  useEffect(() => {
    refresh(true);
  }, [refresh]);

  useEffect(() => {
    if (session?.status !== "in_progress") return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [session?.status]);

  useEffect(() => {
    const syncAIStatus = () => setAiConfigured(getAIConfigStatus().configured);
    syncAIStatus();
    window.addEventListener("focus", syncAIStatus);
    window.addEventListener("storage", syncAIStatus);
    return () => {
      window.removeEventListener("focus", syncAIStatus);
      window.removeEventListener("storage", syncAIStatus);
    };
  }, []);

  const current = useMemo(
    () => (session ? questions.find((q) => q.position === session.current_position) || null : null),
    [questions, session],
  );

  useEffect(() => {
    setAnswerText("");
    setActionError("");
    setActionNeedsSettings(false);
    setTerminateError("");
    if (current?.id) window.scrollTo({ top: 0, behavior: "smooth" });
  }, [current?.id]);

  const phase = current?.phase || "pending";
  const phaseElapsed =
    current?.phase_started_at && phase !== "completed" && phase !== "pending"
      ? Math.max(0, Math.floor((now - new Date(current.phase_started_at).getTime()) / 1000))
      : 0;
  const limit = phaseLimit(phase);
  const overLimit = limit > 0 && phaseElapsed > limit;
  const thinkingTotal = current
    ? current.thinking_seconds + (phase === "main_thinking" || phase === "followup_thinking" ? phaseElapsed : 0)
    : 0;
  const answeringTotal = current
    ? current.answering_seconds + (phase === "main_answering" || phase === "followup_answering" ? phaseElapsed : 0)
    : 0;
  const totalSeconds = session ? Math.max(0, Math.floor((now - new Date(session.started_at).getTime()) / 1000)) : 0;
  const isFollowupPhase = phase === "followup_thinking" || phase === "followup_answering";
  const activeFollowup: FollowupItem | null =
    current && current.current_round > 0 ? current.followups.find((f) => f.round === current.current_round) || null : null;
  const pastFollowups = current ? current.followups.filter((f) => Boolean(f.answer)) : [];
  const isLastQuestion = session ? session.current_position >= session.question_count - 1 : false;
  const modeMeta = session ? MOCK_MODES[session.mode] : null;

  async function perform(action: RoomAction, payload: { answer?: string; round?: number } = {}) {
    if (!current || busyRef.current) return;
    busyRef.current = true;
    setBusyAction(action);
    setActionError("");
    setActionNeedsSettings(false);
    try {
      let result: MockActionResult;
      switch (action) {
        case "begin_answer":
          result = await performMockAction({ action: "begin_answer", sessionQuestionId: current.id });
          break;
        case "submit_main":
          result = await performMockAction({
            action: "submit_main",
            sessionQuestionId: current.id,
            answer: payload.answer ?? "",
          });
          break;
        case "submit_followup":
          result = await performMockAction({
            action: "submit_followup",
            sessionQuestionId: current.id,
            round: payload.round ?? 0,
            answer: payload.answer ?? "",
          });
          break;
        case "advance":
          result = await performMockAction({ action: "advance", sessionQuestionId: current.id });
          break;
      }
      setAnswerText("");
      if (result.action === "advance" && result.done) {
        router.replace(mockReviewHref(sessionId));
        return;
      }
      await refresh(false);
    } catch (err) {
      setActionError(messageOf(err));
      setActionNeedsSettings(isMockAIConfigMissing(err));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  }

  function submitAnswer() {
    if (!current || !answerText.trim() || busyRef.current) return;
    if (phase === "main_answering") {
      void perform("submit_main", { answer: answerText.trim() });
    } else if (phase === "followup_answering") {
      void perform("submit_followup", { round: current.current_round, answer: answerText.trim() });
    }
  }

  async function terminateSession() {
    if (!session || session.status !== "in_progress" || busyRef.current) return;
    const confirmed = window.confirm(
      "确定终止这场模拟面试吗？\n\n终止后本场会标记为“已终止”，计时停止，不能再继续作答，也不会生成复盘。已保存的题目与回答会保留，你可以在历史记录中删除本场。",
    );
    if (!confirmed) return;
    busyRef.current = true;
    setBusyAction("abandon");
    setTerminateError("");
    setActionError("");
    setActionNeedsSettings(false);
    try {
      const updated = await abandonMockSession(session.id);
      // 状态变为 abandoned 后页面渲染“已终止”，计时 effect 随 status 变化自动停止。
      setSession(updated);
      setAnswerText("");
      setNow(Date.now());
    } catch (err) {
      setTerminateError(messageOf(err));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  }

  function renderLegacyAnswer(text: string) {
    return text.split(/\n{2,}/).filter(Boolean).map((part, idx) => (
      <p key={idx} style={{ whiteSpace: "pre-wrap" }}>
        {part}
      </p>
    ));
  }

  if (loading) {
    return (
      <>
        <PageHeader kicker="MOCK ROOM · 模拟面试" title="正在进入考场…" description="在计时里，把知识讲成自己的话。" />
        <div className="panel">
          <LoadingBlock label="正在加载这一场模拟…" />
        </div>
      </>
    );
  }

  if (error || !session) {
    return (
      <>
        <PageHeader kicker="MOCK ROOM · 模拟面试" title="这一场暂时进不去。" />
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>读取模拟失败：</strong>
              {error || "没有找到这次模拟。"}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => refresh(true)}>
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

  if (session.status === "abandoned") {
    return (
      <>
        <PageHeader
          kicker="MOCK ROOM · 模拟面试"
          title="本场模拟已终止。"
          description="已终止的模拟不会进入复盘。你可以回到历史记录删除本场，或重新开始一场。"
        />
        <div className="panel" style={{ padding: 24 }}>
          <p className="muted-text">
            这场模拟已标记为“已终止”，计时已停止，不能继续作答，也不会生成复盘；已保存的题目与回答仍然保留
            {session.total_seconds != null ? `，本场用时 ${formatDuration(session.total_seconds)}` : ""}。
          </p>
          <Link href="/interview/mock/" className="btn btn-primary btn-sm" style={{ marginTop: 14 }}>
            回到历史记录
          </Link>
        </div>
      </>
    );
  }

  if (!current) {
    return (
      <>
        <PageHeader kicker="MOCK ROOM · 模拟面试" title="正在整理考场…" />
        <div className="panel">
          <InlineError>没有找到当前题目。请刷新页面；如果问题持续，回到模拟首页查看记录。</InlineError>
        </div>
      </>
    );
  }

  const submitting = busyAction === "submit_main" || busyAction === "submit_followup";
  const terminating = busyAction === "abandon";
  const canRetrySubmit =
    !actionNeedsSettings &&
    (phase === "main_answering" || phase === "followup_answering") &&
    Boolean(answerText.trim());

  return (
    <>
      <PageHeader
        kicker="MOCK ROOM · 模拟面试"
        title="像在考场一样，把思路说清楚。"
        description="时间会一直走，但不会替你做决定。超时只会提醒，不会自动结束；把每一问答成自己的话。"
        actions={
          <>
            {session.status === "in_progress" ? (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={terminateSession}
                disabled={busyAction !== null}
                title="终止后本场不能继续作答，也不会生成复盘"
              >
                {terminating ? <Spinner /> : <CircleStop size={14} />}
                {terminating ? "正在终止…" : "终止模拟"}
              </button>
            ) : null}
            <Link href="/interview/mock/" className="btn btn-secondary btn-sm">
              <ArrowLeft size={14} /> 暂时离开 · 计时继续
            </Link>
          </>
        }
      />

      {terminateError ? (
        <div style={{ marginBottom: 14 }}>
          <Notice tone="error">
            <div role="alert">
              <strong>终止模拟失败：</strong>
              {terminateError}
            </div>
          </Notice>
        </div>
      ) : null}

      {aiConfigured === false ? (
        <div style={{ marginBottom: 14 }}>
          <Notice tone="error">
            <div>
              <strong>当前浏览器还没有配置 AI 服务。</strong>{" "}
              可以先看题，但提交主答或追问前需要先到
              <Link
                href="/settings"
                style={{ marginLeft: 6, fontWeight: 600, textDecoration: "underline" }}
              >
                设置页
              </Link>
              填写并保存 API Key、Base URL 与模型。
            </div>
          </Notice>
        </div>
      ) : null}

      <div className="mock-room-top panel animate-enter">
        <div className="mock-progress-main">
          <div className="mock-progress-label">
            <span>
              第 <strong>{session.current_position + 1}</strong> / {session.question_count} 题
            </span>
            <span>{modeMeta?.name} · {MOCK_TOTAL_QUESTION_LIMIT} 轮追问</span>
          </div>
          <div className="mock-progress-dots" aria-hidden="true">
            {Array.from({ length: session.question_count }, (_, idx) => {
              const q = questions.find((item) => item.position === idx);
              const state = q?.phase === "completed" ? "done" : idx === session.current_position ? "now" : "todo";
              return <i key={idx} className={state} />;
            })}
          </div>
        </div>
        <div className="mock-session-timer">
          <Timer size={15} /> 本场用时 <strong>{formatDuration(totalSeconds)}</strong>
        </div>
      </div>

      <div className="mock-room-grid animate-enter-delay">
        <section className="panel mock-main-panel" aria-live="polite">
          <div className="mock-q-head">
            <div className="mock-q-tags">
              <Tag tone="clay">{current.category}</Tag>
              <Tag tone="muted">{DIFFICULTY_LABELS[current.difficulty] || "基础"}</Tag>
            </div>
            <span className={`mock-phase-badge phase-${phase} ${overLimit ? "is-over" : ""}`}>
              {PHASE_LABEL[phase] || phase}
              {overLimit ? " · 已超时" : ""}
            </span>
          </div>

          <h1 className="mock-room-question">{current.question}</h1>

          {current.main_answer ? (
            <div className="mock-main-record">
              <details className="mock-main-answer">
                <summary>
                  <span>你的主答</span>
                  <small>点击展开 / 收起</small>
                </summary>
                <div className="mock-answer-plain">{renderLegacyAnswer(current.main_answer)}</div>
              </details>
              {current.main_feedback ? (
                <div className="mock-feedback-bubble">
                  <span>主答反馈</span>
                  <p>{current.main_feedback}</p>
                </div>
              ) : null}
            </div>
          ) : null}

          {pastFollowups.length > 0 ? (
            <div className="mock-followup-history">
              {pastFollowups.map((f) => (
                <div className="mock-round-card" key={f.round}>
                  <div className="mock-round-head">
                    <span>追问 {f.round} / {MOCK_TOTAL_QUESTION_LIMIT}</span>
                    <span>已记录</span>
                  </div>
                  <p className="mock-round-prompt">{f.prompt}</p>
                  <div className="mock-answer-record">
                    <span>我的回答</span>
                    <div className="mock-answer-plain">{renderLegacyAnswer(f.answer || "")}</div>
                  </div>
                  {f.feedback ? (
                    <div className="mock-feedback-bubble">
                      <span>AI 反馈</span>
                      <p>{f.feedback}</p>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {isFollowupPhase && activeFollowup ? (
            <div className="mock-active-followup">
              <p className="mock-active-kicker">
                <Sparkles size={13} /> 追问 {current.current_round} / {MOCK_TOTAL_QUESTION_LIMIT}
              </p>
              <h2>{activeFollowup.prompt}</h2>
              <p className="mock-active-note">
                {session.mode === "gentle" ? "温和追问：接住提示，再把思路说完整。" : "压力追问：先稳住结构，再给出依据与边界。"}
              </p>
            </div>
          ) : null}

          {phase === "completed" ? (
            <div className="mock-complete-block animate-enter">
              <div className="mock-closing">
                <p className="section-eyebrow">QUESTION CLOSED</p>
                <h2>本题收束</h2>
                {current.closing_feedback ? <p>{current.closing_feedback}</p> : <p>本题的三轮追问已完成。</p>}
              </div>
              {(current.improvement_points || []).length ? (
                <div className="mock-improvement-points">
                  <p>带走这几条改进点</p>
                  <ul>
                    {(current.improvement_points || []).map((point, idx) => (
                      <li key={idx}>{point}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mock-control-zone">
            {phase === "main_thinking" || phase === "followup_thinking" ? (
              <div className="mock-thinking-box">
                <span className="mock-thinking-icon">
                  <Clock size={20} />
                </span>
                <div>
                  <h3>{phase === "main_thinking" ? "先想一想，再开始作答" : "先组织一下，再回答追问"}</h3>
                  <p>
                    {phase === "main_thinking"
                      ? "思考时间会单独记录。准备好后点“开始作答”，作答计时才会开始。"
                      : "追问不是抢答。想清楚它真正问的是什么，再开始作答。"}
                  </p>
                </div>
                <button type="button" className="btn btn-primary btn-lg" onClick={() => perform("begin_answer")} disabled={busyAction !== null}>
                  {busyAction === "begin_answer" ? <Spinner /> : <Play size={16} fill="currentColor" />}
                  {phase === "main_thinking" ? "开始作答" : "开始回答追问"}
                </button>
              </div>
            ) : null}

            {phase === "main_answering" || phase === "followup_answering" ? (
              <div className="mock-answer-input">
                <label htmlFor="mock-answer">
                  {phase === "main_answering" ? "写下你的主答" : `写下你对第 ${current.current_round} 轮追问的回答`}
                </label>
                <textarea
                  id="mock-answer"
                  className="textarea mock-answer-textarea"
                  value={answerText}
                  onChange={(event) => setAnswerText(event.target.value)}
                  placeholder={
                    phase === "main_answering"
                      ? "像口述一样，把思路写下来：先给判断，再给依据，最后说明边界…"
                      : "直接回应这道追问。如果暂时不确定，也可以说明你的推理与需要查证的部分…"
                  }
                  disabled={submitting || terminating}
                  autoFocus
                />
                <div className="mock-answer-actions">
                  <span>{submitting ? "AI 正在阅读你的回答，并准备下一轮反馈…" : "提交后会生成反馈；同一题最多 3 轮追问。"}</span>
                  <button type="button" className="btn btn-primary" onClick={submitAnswer} disabled={submitting || terminating || !answerText.trim()}>
                    {submitting ? <Spinner /> : <Send size={15} />}
                    {submitting ? "正在生成反馈…" : "提交回答"}
                  </button>
                </div>
              </div>
            ) : null}

            {phase === "completed" ? (
              <div className="mock-next-row">
                <div>
                  <strong>{isLastQuestion ? "所有题目都完成了。" : "这一题完成了，继续下一题。"}</strong>
                  <span>{isLastQuestion ? "本场总用时与全部记录会保存到复盘页。" : "下一题会重新开始思考计时。"}</span>
                </div>
                <button type="button" className="btn btn-primary btn-lg" onClick={() => perform("advance")} disabled={busyAction !== null}>
                  {busyAction === "advance" ? <Spinner /> : null}
                  {isLastQuestion ? "完成本场，查看复盘" : "进入下一题"} <ArrowRight size={16} />
                </button>
              </div>
            ) : null}

            {actionError ? (
              <div className="notice notice-error" style={{ marginTop: 13 }} role="alert">
                <div>
                  {actionError}
                  {actionNeedsSettings ? (
                    <Link href="/settings" className="btn btn-primary btn-sm" style={{ marginLeft: 10 }}>
                      前往设置
                    </Link>
                  ) : null}
                  {canRetrySubmit ? (
                    <button type="button" className="btn btn-primary btn-sm" style={{ marginLeft: 10 }} onClick={submitAnswer} disabled={busyAction !== null}>
                      重试提交
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 6 }} onClick={() => refresh(false)} disabled={busyAction !== null}>
                    刷新进度
                  </button>
                  {canRetrySubmit ? <span style={{ marginLeft: 8 }}>你的回答仍保留在输入框中。</span> : null}
                </div>
              </div>
            ) : null}
          </div>
        </section>

        <aside className="mock-room-side" aria-label="计时与当前状态">
          <section className="panel mock-timer-card">
            <p className="section-eyebrow">LIVE TIMER</p>
            {phase === "completed" ? (
              <div className="mock-timer-complete">
                <span className="mock-timer-check"><Check size={18} /></span>
                <strong>本题已完成</strong>
                <p>可以查看收束反馈，或进入下一题。</p>
              </div>
            ) : (
              <>
                <p className="mock-timer-phase">{PHASE_LABEL[phase] || "准备中"}</p>
                <p className={`mock-timer-now ${overLimit ? "is-over" : ""}`}>{formatDuration(phaseElapsed)}</p>
                <p className={`mock-timer-limit ${overLimit ? "is-over" : ""}`}>
                  {overLimit ? `已超时 +${formatDuration(phaseElapsed - limit)} · 仍可继续` : `建议 ${formatDuration(limit)} · 剩余 ${formatDuration(Math.max(0, limit - phaseElapsed))}`}
                </p>
                <div className="mock-timer-track" aria-hidden="true">
                  <span className={overLimit ? "is-over" : ""} style={{ width: `${Math.min(100, limit ? (phaseElapsed / limit) * 100 : 0)}%` }} />
                </div>
              </>
            )}
            <div className="mock-question-totals">
              <div>
                <span>本题思考合计</span>
                <strong>{formatDuration(thinkingTotal)}</strong>
              </div>
              <div>
                <span>本题作答合计</span>
                <strong>{formatDuration(answeringTotal)}</strong>
              </div>
            </div>
            <p className="mock-timer-note">
              思考与作答按当前浏览器时间累计，刷新或离开后回来会按保存的时间戳续算；超出建议时长只提醒，不强制终止。
            </p>
          </section>

          <section className={`panel mock-mode-card ${session.mode}`}>
            <span className="mock-mode-icon">{session.mode === "gentle" ? <Heart size={18} /> : <Flame size={18} />}</span>
            <div>
              <p className="section-eyebrow">MODE</p>
              <h3>{modeMeta?.name}</h3>
              <p>{modeMeta?.description}</p>
            </div>
          </section>

          <section className="panel mock-rules-card">
            <p className="section-eyebrow">IN THE ROOM</p>
            <ul>
              <li>每道主答后进入 <b>3 轮追问</b>，每轮都单独保存。</li>
              <li>先点“开始作答”再输入，思考与作答分开计时。</li>
              <li>如暂时离开，本场计时继续；回来可接着作答（按当前浏览器时间计算）。</li>
              <li>中途不想继续时可以“终止模拟”；终止后计时停止、不能继续作答，也不会生成复盘。</li>
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}

/** 静态导出时的骨架屏；useSearchParams 需要 Suspense 边界。 */
export default function MockSessionPage() {
  return (
    <Suspense
      fallback={
        <>
          <PageHeader kicker="MOCK ROOM · 模拟面试" title="正在进入考场…" description="在计时里，把知识讲成自己的话。" />
          <div className="panel">
            <LoadingBlock label="正在加载这一场模拟…" />
          </div>
        </>
      }
    >
      <MockSessionRoom />
    </Suspense>
  );
}
