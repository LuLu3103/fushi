"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Circle,
  Flame,
  Medal,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Users,
} from "lucide-react";
import { EmptyState, InlineError, LoadingBlock } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import {
  LEADERBOARD_PRIVACY_NOTE,
  LEADERBOARD_RPC,
  NICKNAME_MAX_LENGTH,
  buildLeaderboard,
  countCharacters,
  errorText,
  leaderboardErrorMessage,
  summarizeLeaderboard,
  validateNickname,
  type LeaderboardEntry,
} from "@/lib/literature-leaderboard";
import styles from "./LiteratureLeaderboard.module.css";

type LoadMode = "initial" | "refresh";
type NicknameFeedback = { tone: "success" | "error"; text: string };

/**
 * 文献打卡同伴面板：调用 0007 的只读 RPC 展示今日是否打卡与本月排行，
 * 并在面板内提供 1–20 字符的昵称修改（写入 auth 用户 metadata）。
 * 自身文献记录变化时，父组件递增 refreshKey 即可同时刷新排行榜。
 */
export default function LiteratureLeaderboard({ refreshKey = 0 }: { refreshKey?: number }) {
  const supabase = useMemo(() => createClient(), []);

  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const hasLoadedRef = useRef(false);
  const requestIdRef = useRef(0);

  const [profileName, setProfileName] = useState("");
  const [nicknameReady, setNicknameReady] = useState(false);
  const [editingNickname, setEditingNickname] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [nicknameError, setNicknameError] = useState("");
  const [savingNickname, setSavingNickname] = useState(false);
  const [nicknameFeedback, setNicknameFeedback] = useState<NicknameFeedback | null>(null);

  const loadLeaderboard = useCallback(
    async (mode: LoadMode) => {
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      if (mode === "initial") setLoading(true);
      else setRefreshing(true);
      setError("");
      try {
        const { data, error: rpcError } = await supabase.rpc(LEADERBOARD_RPC);
        if (rpcError) throw rpcError;
        if (requestIdRef.current !== requestId) return;
        hasLoadedRef.current = true;
        setEntries(buildLeaderboard(data));
      } catch (err) {
        if (requestIdRef.current !== requestId) return;
        setError(leaderboardErrorMessage(err));
      } finally {
        if (requestIdRef.current === requestId) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [supabase],
  );

  // 首次进入与页面新增/补卡/删除后的 refreshKey 变化都走同一个加载入口。
  useEffect(() => {
    void loadLeaderboard(hasLoadedRef.current ? "refresh" : "initial");
  }, [loadLeaderboard, refreshKey]);

  // 卸载后让尚未返回的请求失效，避免异步结果再写入状态。
  useEffect(
    () => () => {
      requestIdRef.current += 1;
    },
    [],
  );

  // 昵称输入框初始值只读当前 user metadata 的 display_name，不读取或展示邮箱。
  useEffect(() => {
    let cancelled = false;
    async function loadNickname() {
      try {
        const { data, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (cancelled) return;
        const raw = data.user?.user_metadata?.display_name;
        const initial = typeof raw === "string" ? raw.trim() : "";
        setProfileName(initial);
        setNicknameDraft(initial);
      } catch (err) {
        if (!cancelled) {
          setNicknameFeedback({
            tone: "error",
            text: `读取当前昵称失败：${errorText(err) || "请稍后重试"}。`,
          });
        }
      } finally {
        if (!cancelled) setNicknameReady(true);
      }
    }
    void loadNickname();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const summary = useMemo(() => summarizeLeaderboard(entries), [entries]);
  const selfEntry = summary.self;
  const shownNickname = selfEntry?.displayName ?? profileName;
  const trimmedDraftLength = countCharacters(nicknameDraft.trim());

  function refreshLeaderboard() {
    if (loading || refreshing) return;
    void loadLeaderboard(hasLoadedRef.current ? "refresh" : "initial");
  }

  function openNicknameEditor() {
    if (!nicknameReady || savingNickname) return;
    setNicknameDraft(profileName);
    setNicknameError("");
    setNicknameFeedback(null);
    setEditingNickname(true);
  }

  function cancelNicknameEditor() {
    if (savingNickname) return;
    setEditingNickname(false);
    setNicknameError("");
    setNicknameDraft(profileName);
  }

  async function submitNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingNickname) return;
    setNicknameError("");
    setNicknameFeedback(null);
    const result = validateNickname(nicknameDraft);
    if (!result.ok) {
      setNicknameError(result.error);
      return;
    }
    setSavingNickname(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({
        data: { display_name: result.nickname },
      });
      if (updateError) throw updateError;
      setProfileName(result.nickname);
      setNicknameDraft(result.nickname);
      setEditingNickname(false);
      // 先更新自己这一行，再以 RPC 返回为准刷新名次与所有同伴状态。
      setEntries((previous) =>
        previous.map((entry) =>
          entry.isSelf ? { ...entry, displayName: result.nickname } : entry,
        ),
      );
      setNicknameFeedback({ tone: "success", text: "昵称已更新，同伴们会看到新的称呼。" });
      await loadLeaderboard(hasLoadedRef.current ? "refresh" : "initial");
    } catch (err) {
      setNicknameError(`昵称保存失败：${errorText(err) || "请稍后重试"}。`);
    } finally {
      setSavingNickname(false);
    }
  }

  const busy = loading || refreshing;
  const initialLoading = loading && entries.length === 0;
  const fatalError = Boolean(error) && entries.length === 0;

  return (
    <section
      className={`panel ${styles.panel}`}
      aria-labelledby="literature-leaderboard-title"
      aria-busy={busy}
    >
      <div className={styles.head}>
        <div className={styles.headMain}>
          <p className="section-eyebrow">CHECK-IN COMPANIONS</p>
          <h2 id="literature-leaderboard-title" className={`section-title ${styles.title}`}>
            <Trophy className={styles.titleIcon} size={20} aria-hidden="true" />
            打卡同伴 · 本月排行
          </h2>
          <p className={styles.summary} aria-live="polite">
            {initialLoading ? (
              "正在统计今日打卡…"
            ) : fatalError ? (
              "今日已打卡 —/— 人"
            ) : (
              <>
                今日已打卡 <strong>{summary.checkedToday}</strong>/<strong>{summary.total}</strong> 人
                <span className={styles.summaryRule}>
                  {" "}
                  · 按本月打卡天数排序（含补卡）
                </span>
              </>
            )}
          </p>
        </div>
        <div className={styles.headActions}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={refreshLeaderboard}
            disabled={busy}
            aria-label="刷新打卡同伴排行榜"
          >
            <RefreshCw
              className={busy ? styles.spinning : undefined}
              size={13}
              aria-hidden="true"
            />
            {refreshing ? "刷新中…" : loading ? "加载中…" : "刷新"}
          </button>
        </div>
      </div>

      <p className={styles.privacy}>
        <ShieldCheck size={14} aria-hidden="true" />
        <span>{LEADERBOARD_PRIVACY_NOTE}。</span>
      </p>

      <div className={styles.meRow}>
        <span className={styles.meLabel}>我的昵称</span>
        <span className={styles.myName}>
          {!nicknameReady && !selfEntry ? "读取中…" : shownNickname || "尚未设置昵称"}
        </span>
        {!editingNickname ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={openNicknameEditor}
            disabled={!nicknameReady || savingNickname}
          >
            <Pencil size={13} aria-hidden="true" />
            {nicknameReady ? "修改昵称" : "读取昵称…"}
          </button>
        ) : null}
      </div>

      {nicknameFeedback ? (
        <div
          className={`notice ${
            nicknameFeedback.tone === "success" ? "notice-success" : "notice-error"
          } ${styles.feedback}`}
          role={nicknameFeedback.tone === "error" ? "alert" : "status"}
        >
          {nicknameFeedback.text}
        </div>
      ) : null}

      {editingNickname ? (
        <form
          id="literature-nickname-form"
          className={styles.nickForm}
          onSubmit={submitNickname}
          noValidate
        >
          <div className={styles.nickFormHead}>
            <label className="label" htmlFor="literature-nickname">
              显示昵称
            </label>
            <span
              className={`${styles.counter} ${
                trimmedDraftLength > NICKNAME_MAX_LENGTH ? styles.counterOver : ""
              }`}
              aria-hidden="true"
            >
              {trimmedDraftLength}/{NICKNAME_MAX_LENGTH}
            </span>
          </div>
          <div className={styles.nickFormRow}>
            <input
              id="literature-nickname"
              className={`input ${styles.nickInput}`}
              type="text"
              value={nicknameDraft}
              onChange={(event) => {
                setNicknameDraft(event.target.value);
                if (nicknameError) setNicknameError("");
              }}
              placeholder="输入 1–20 个字符的昵称"
              autoFocus
              autoComplete="nickname"
              disabled={savingNickname}
              aria-invalid={nicknameError ? true : undefined}
              aria-describedby={
                nicknameError
                  ? "literature-nickname-hint literature-nickname-error"
                  : "literature-nickname-hint"
              }
            />
            <div className={styles.nickFormActions}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingNickname}>
                {savingNickname ? null : <Check size={14} aria-hidden="true" />}
                {savingNickname ? "保存中…" : "保存昵称"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={cancelNicknameEditor}
                disabled={savingNickname}
              >
                取消
              </button>
            </div>
          </div>
          {nicknameError ? (
            <p id="literature-nickname-error" className={styles.fieldError} role="alert">
              {nicknameError}
            </p>
          ) : null}
          <p id="literature-nickname-hint" className="hint">
            1–20 个字符，首尾空格会自动去掉。保存后立即刷新排行榜，其他同伴只会看到新昵称。
          </p>
        </form>
      ) : null}

      {initialLoading ? (
        <div className={styles.stateBox}>
          <LoadingBlock label="正在看看同伴们的打卡…" />
        </div>
      ) : fatalError ? (
        <div className={styles.stateBox}>
          <InlineError>
            <div className={styles.errorBody}>
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={refreshLeaderboard}
                disabled={refreshing}
              >
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          icon={<Users size={22} />}
          title="还没有同伴上榜"
          description="排行榜会展示已加入同伴的昵称与打卡统计。叫上同伴一起记录今天的文献吧。"
        />
      ) : (
        <>
          {error ? (
            <div className={styles.inlineError}>
              <InlineError>
                <div className={styles.errorBody}>
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{error}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={refreshLeaderboard}
                    disabled={refreshing}
                  >
                    重试
                  </button>
                </div>
              </InlineError>
            </div>
          ) : null}

          <div role="region" aria-label="本月文献打卡排行榜列表">
            <div className={styles.columns}>
              <span>名次</span>
              <span>同伴</span>
              <span>今日状态</span>
              <span className={styles.alignRight}>本月打卡</span>
            </div>
            <ol className={styles.list}>
              {entries.map((entry) => {
                const topThree = entry.rank <= 3;
                return (
                  <li
                    key={entry.userId}
                    className={`${styles.row} ${entry.isSelf ? styles.selfRow : ""}`}
                  >
                    <span
                      className={`${styles.rank} ${topThree ? styles.rankMedal : ""}`}
                      data-rank={topThree ? entry.rank : undefined}
                    >
                      {topThree ? <Medal size={14} aria-hidden="true" /> : null}
                      <span>{entry.rank}</span>
                    </span>
                    <div className={styles.person}>
                      <div className={styles.nameLine}>
                        <span className={styles.name}>{entry.displayName}</span>
                        {entry.isSelf ? <span className="tag tag-clay">你</span> : null}
                      </div>
                      {entry.currentStreak > 0 ? (
                        <span className={styles.streak}>
                          <Flame size={11} aria-hidden="true" /> 连续 {entry.currentStreak} 天
                        </span>
                      ) : null}
                    </div>
                    <span
                      className={`${styles.today} ${
                        entry.todayChecked ? styles.todayDone : styles.todayMissed
                      }`}
                    >
                      {entry.todayChecked ? (
                        <CheckCircle2 size={15} aria-hidden="true" />
                      ) : (
                        <Circle size={15} aria-hidden="true" />
                      )}
                      {entry.todayChecked ? "今日已打卡" : "今日未打卡"}
                    </span>
                    <span className={styles.month}>
                      <span className={styles.monthLabel}>本月</span>
                      <strong>{entry.monthCheckins}</strong>
                      <small> 天</small>
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        </>
      )}
    </section>
  );
}
