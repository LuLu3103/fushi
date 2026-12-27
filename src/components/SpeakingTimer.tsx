"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  History,
  Play,
  RefreshCw,
  Square,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import { notifyToast } from "@/components/ToastHost";
import { Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import {
  TIMED_SESSIONS_HISTORY_LIMIT,
  TIMED_SESSIONS_TABLE,
  TIMER_TICK_MS,
  buildTimedSessionPayload,
  buildTimedSessions,
  formatSessionDuration,
  formatShanghaiDateTime,
  formatTimerClock,
  resolveTimerSubject,
  timedSessionsErrorMessage,
  truncateSnapshot,
  type SpeakingTimedSession,
  type SpeakingTimerMode,
  type SpeakingTimerQuestion,
  type SpeakingTimerSubject,
} from "@/lib/speaking-timer";
import styles from "./SpeakingTimer.module.css";

type RunState = { startedAt: number; subject: SpeakingTimerSubject };
type HistoryLoadMode = "initial" | "refresh";

export default function SpeakingTimer({
  selectedQuestion,
}: {
  selectedQuestion: SpeakingTimerQuestion | null;
}) {
  const supabase = useMemo(() => createClient(), []);

  // 只保存在组件状态里：刷新或离开 /speaking 后运行中的计时自然重置。
  const [mode, setMode] = useState<SpeakingTimerMode>("question");
  const [run, setRun] = useState<RunState | null>(null);
  const [now, setNow] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState("");
  const [lastSaved, setLastSaved] = useState<number | null>(null);

  const [sessions, setSessions] = useState<SpeakingTimedSession[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyRefreshing, setHistoryRefreshing] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedRef = useRef(false);

  const selectedId = selectedQuestion?.id ?? "";
  const selectedText = selectedQuestion?.question ?? "";
  const subject = useMemo(
    () =>
      resolveTimerSubject(
        mode,
        selectedId && selectedText ? { id: selectedId, question: selectedText } : null,
      ),
    [mode, selectedId, selectedText],
  );

  const loadHistory = useCallback(
    async (loadMode: HistoryLoadMode) => {
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      if (loadMode === "initial") setHistoryLoading(true);
      else setHistoryRefreshing(true);
      setHistoryError("");
      try {
        // RLS 只返回本人记录；按创建时间倒序取最近 20 条。
        const { data, error: loadError } = await supabase
          .from(TIMED_SESSIONS_TABLE)
          .select("id, question_id, question_snapshot, started_at, ended_at, duration_seconds, created_at")
          .order("created_at", { ascending: false })
          .limit(TIMED_SESSIONS_HISTORY_LIMIT);
        if (loadError) throw loadError;
        if (requestIdRef.current !== requestId) return;
        hasLoadedRef.current = true;
        setSessions(buildTimedSessions(data));
      } catch (err) {
        if (requestIdRef.current !== requestId) return;
        setHistoryError(timedSessionsErrorMessage(err, "load"));
      } finally {
        if (requestIdRef.current === requestId) {
          setHistoryLoading(false);
          setHistoryRefreshing(false);
        }
      }
    },
    [supabase],
  );

  useEffect(() => {
    void loadHistory("initial");
    // 卸载后让尚未返回的查询失效，避免异步结果再写入状态。
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadHistory]);

  // 每 250ms 用 Date.now() 校准一次，避免 interval 漂移；结束时的秒数仍按起止时间计算。
  useEffect(() => {
    if (!run) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, TIMER_TICK_MS);
    return () => window.clearInterval(timer);
  }, [run]);

  const isRunning = run !== null;
  const activeSubject = run ? run.subject : subject;
  const elapsedMs = run ? Math.max(0, now - run.startedAt) : 0;
  const clock = formatTimerClock(elapsedMs);
  const historyBusy = historyLoading || historyRefreshing;
  const canRefreshHistory = !historyBusy && deletingId === null;

  function startTimer() {
    if (run || savingRef.current) return;
    const startedAt = Date.now();
    setRun({ startedAt, subject });
    setNow(startedAt);
    setSaveError("");
    setLastSaved(null);
  }

  async function finishTimer() {
    if (!run || savingRef.current) return;
    const payload = buildTimedSessionPayload(run.subject, run.startedAt, Date.now());
    savingRef.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const { error: insertError } = await supabase.from(TIMED_SESSIONS_TABLE).insert(payload);
      if (insertError) throw insertError;
      // 只有写入成功才停止计时；失败时 run 保持不变，计时继续走。
      setLastSaved(payload.duration_seconds);
      setRun(null);
      notifyToast(
        `本次口语练习已记录，用时 ${formatSessionDuration(payload.duration_seconds)}。`,
        "success",
      );
      hasLoadedRef.current = true;
      void loadHistory("refresh");
    } catch (err) {
      const message = timedSessionsErrorMessage(err, "save");
      setSaveError(message);
      notifyToast(message, "error");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function abortTimer() {
    if (!run || savingRef.current) return;
    setRun(null);
    setSaveError("");
    notifyToast("已终止本次计时，本次未写入记录。", "info");
  }

  function refreshHistory() {
    if (!canRefreshHistory) return;
    void loadHistory(hasLoadedRef.current ? "refresh" : "initial");
  }

  async function removeSession(session: SpeakingTimedSession) {
    if (deletingId !== null) return;
    const confirmed = window.confirm(
      `确定删除这条计时记录吗？\n${formatShanghaiDateTime(session.created_at)} · 时长 ${formatSessionDuration(session.duration_seconds)}\n删除后无法恢复。`,
    );
    if (!confirmed) return;
    setDeletingId(session.id);
    setHistoryError("");
    try {
      const { data, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!data.user) throw new Error("登录状态已失效，请重新登录。");
      const { error: deleteError } = await supabase
        .from(TIMED_SESSIONS_TABLE)
        .delete()
        .eq("id", session.id)
        .eq("user_id", data.user.id);
      if (deleteError) throw deleteError;
      setSessions((previous) => previous.filter((item) => item.id !== session.id));
      notifyToast("计时记录已删除。", "success");
      // 后台再同步一次，补齐 limit 20 被删掉后的空缺；本地已立即更新。
      void loadHistory("refresh");
    } catch (err) {
      const message = timedSessionsErrorMessage(err, "delete");
      setHistoryError(message);
      notifyToast(message, "error");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section
      className={`panel ${styles.panel}`}
      aria-labelledby="speaking-timer-title"
      aria-busy={saving}
    >
      <div className={styles.layout}>
        <div className={styles.timerPane}>
          <div className={styles.paneHead}>
            <div>
              <p className="section-eyebrow">TIMED PRACTICE</p>
              <h2 id="speaking-timer-title" className={`section-title ${styles.title}`}>
                <Timer size={18} className={styles.titleIcon} aria-hidden="true" />
                口语计时练习
              </h2>
            </div>
            {isRunning ? (
              <span className={styles.liveBadge}>
                <span className={styles.liveDot} aria-hidden="true" />
                {saving ? "正在保存" : "计时中"}
              </span>
            ) : null}
          </div>

          <p className={styles.intro}>
            开口练习，用计时留下每次努力。只记录时长和题目，不录音、不上传音频。
          </p>

          <div className={styles.modeRow} role="group" aria-label="计时练习题目绑定方式">
            <button
              type="button"
              className={`${styles.modeOption} ${
                activeSubject.mode === "question" ? styles.modeOptionActive : ""
              }`}
              aria-pressed={activeSubject.mode === "question"}
              disabled={isRunning || saving || !selectedQuestion}
              onClick={() => setMode("question")}
            >
              跟当前题目
            </button>
            <button
              type="button"
              className={`${styles.modeOption} ${
                activeSubject.mode === "free" ? styles.modeOptionActive : ""
              }`}
              aria-pressed={activeSubject.mode === "free"}
              disabled={isRunning || saving}
              onClick={() => setMode("free")}
            >
              自由练习
            </button>
          </div>

          <div className={styles.subjectBox}>
            <span className={styles.subjectLabel}>
              {activeSubject.mode === "question" ? "本次绑定当前题目" : "本次为自由练习"}
            </span>
            <p
              className={styles.subjectText}
              lang={activeSubject.mode === "question" ? "en" : undefined}
            >
              {activeSubject.mode === "question"
                ? activeSubject.snapshot
                : `${activeSubject.snapshot} · 不绑定题目，只记录用时`}
            </p>
          </div>
          {!selectedQuestion && !isRunning ? (
            <p className={styles.noQuestionHint}>
              当前没有选中的题目，本次将按自由口语练习记录。
            </p>
          ) : null}

          <div className={`${styles.clockBox} ${isRunning ? styles.clockBoxRunning : ""}`}>
            <div
              className={styles.clock}
              role="timer"
              aria-label={`本次已计时 ${clock}`}
              aria-live="off"
            >
              {clock}
            </div>
            <p className={styles.clockMeta} aria-live="polite">
              {saving
                ? "正在保存本次记录…"
                : isRunning
                  ? "计时中，结束后记录实际用时"
                  : "从 00:00 开始计时，结束后可选择记录或终止"}
            </p>
          </div>

          {!isRunning ? (
            <div className={styles.actions}>
              <button
                type="button"
                className={`btn btn-primary ${styles.actionButton}`}
                onClick={startTimer}
                disabled={saving}
              >
                <Play size={15} aria-hidden="true" />
                开始计时
              </button>
            </div>
          ) : (
            <div className={styles.actions}>
              <button
                type="button"
                className={`btn btn-primary ${styles.actionButton}`}
                onClick={() => void finishTimer()}
                disabled={saving}
              >
                {saving ? <Spinner /> : <Square size={13} aria-hidden="true" />}
                {saving ? "正在保存…" : "结束并记录"}
              </button>
              <button
                type="button"
                className={`btn btn-danger ${styles.actionButton}`}
                onClick={abortTimer}
                disabled={saving}
              >
                <X size={14} aria-hidden="true" />
                终止
              </button>
            </div>
          )}

          {!isRunning && lastSaved !== null ? (
            <p className={styles.savedNote} role="status">
              <CheckCircle2 size={14} aria-hidden="true" />
              上一次已记录：{formatSessionDuration(lastSaved)}
            </p>
          ) : null}

          {saveError ? (
            <div className={`notice notice-error ${styles.saveError}`} role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{saveError}</span>
            </div>
          ) : null}

          <p className={styles.hint}>
            开始后计时最多 24 小时；终止、刷新或离开页面都会丢弃尚未结束的计时。
          </p>
        </div>

        <div className={styles.historyPane}>
          <div className={styles.historyHead}>
            <div>
              <p className="section-eyebrow">TIMED RECORDS</p>
              <h3 className={styles.historyTitle}>
                <History size={17} aria-hidden="true" />
                计时记录
                <span className={styles.historyCount}>{sessions.length}</span>
              </h3>
              <p className={styles.historyHint}>
                最近 {TIMED_SESSIONS_HISTORY_LIMIT} 条 · 时间按上海时区显示
              </p>
            </div>
            <button
              type="button"
              className={`btn btn-ghost btn-sm ${styles.refreshButton}`}
              onClick={refreshHistory}
              disabled={!canRefreshHistory}
              aria-label="刷新计时记录"
            >
              <RefreshCw
                size={13}
                className={historyBusy ? styles.spinning : undefined}
                aria-hidden="true"
              />
              {historyRefreshing ? "刷新中…" : historyLoading ? "加载中…" : "刷新"}
            </button>
          </div>

          {historyError ? (
            <div className={`notice notice-error ${styles.historyError}`} role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span className={styles.historyErrorText}>{historyError}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={refreshHistory}
                disabled={!canRefreshHistory}
              >
                重试
              </button>
            </div>
          ) : null}

          {historyLoading && sessions.length === 0 ? (
            <div className={styles.stateBox} role="status" aria-live="polite">
              <Spinner className="spinner-dark" />
              <span>正在读取计时记录…</span>
            </div>
          ) : sessions.length === 0 ? (
            historyError ? null : (
              <div className={styles.emptyBox}>
                <History size={22} aria-hidden="true" />
                <p>
                  <strong>还没有计时记录</strong>
                </p>
                <p>开始一次口语计时，结束后点击“结束并记录”，时长就会保存在这里。</p>
              </div>
            )
          ) : (
            <ul className={styles.records} aria-label="计时记录列表">
              {sessions.map((session) => {
                const deleting = deletingId === session.id;
                const freePractice = session.question_id === null;
                return (
                  <li key={session.id} className={styles.record}>
                    <div className={styles.recordHead}>
                      <span className={styles.duration}>
                        <Clock3 size={13} aria-hidden="true" />
                        {formatSessionDuration(session.duration_seconds)}
                      </span>
                      <span className={`tag ${freePractice ? "tag-muted" : "tag-clay"}`}>
                        {freePractice ? "自由练习" : "跟题练习"}
                      </span>
                      <time className={styles.recordTime} dateTime={session.created_at}>
                        {formatShanghaiDateTime(session.created_at)}
                      </time>
                      <button
                        type="button"
                        className={`btn btn-ghost btn-sm ${styles.deleteButton}`}
                        onClick={() => void removeSession(session)}
                        disabled={deletingId !== null}
                        aria-label={`删除 ${formatShanghaiDateTime(session.created_at)} 的计时记录`}
                      >
                        {deleting ? (
                          <Spinner className={styles.deleteSpinner} />
                        ) : (
                          <Trash2 size={13} aria-hidden="true" />
                        )}
                        {deleting ? "删除中…" : "删除"}
                      </button>
                    </div>
                    <p
                      className={styles.recordQuestion}
                      lang={freePractice ? undefined : "en"}
                    >
                      {truncateSnapshot(session.question_snapshot)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
