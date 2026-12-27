"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  BookMarked,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Flame,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import Modal from "@/components/Modal";
import LiteratureLeaderboard from "@/components/LiteratureLeaderboard";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import {
  addDays,
  calendarDayStatus,
  checkMakeupEligibility,
  computeStreak,
  formatZhDate,
  monthGrid,
  monthKey,
  monthLitStats,
  shiftMonth,
  shanghaiDate,
  todayShanghai,
  WEEKDAY_LABELS,
} from "@/lib/study";
import type { LiteratureRecord } from "@/lib/types";

type RecordModalState =
  | { mode: "add"; date: string }
  | { mode: "makeup"; date: string }
  | { mode: "edit"; record: LiteratureRecord };

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

function monthLabel(year: number, monthIndex: number): string {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "UTC", year: "numeric", month: "long" }).format(
    new Date(Date.UTC(year, monthIndex, 1)),
  );
}

export default function LiteraturePage() {
  const supabase = useMemo(() => createClient(), []);
  const [today, setToday] = useState("");
  const [records, setRecords] = useState<LiteratureRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [viewMonth, setViewMonth] = useState<{ year: number; monthIndex: number } | null>(null);

  const [modalState, setModalState] = useState<RecordModalState | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formId, setFormId] = useState("");
  const [formNote, setFormNote] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LiteratureRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const nowToday = todayShanghai();
    setToday(nowToday);
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", year: "numeric", month: "numeric" }).formatToParts(now);
    const year = Number(parts.find((p) => p.type === "year")?.value || nowToday.slice(0, 4));
    const month = Number(parts.find((p) => p.type === "month")?.value || nowToday.slice(5, 7));
    setViewMonth((prev) => prev ?? { year, monthIndex: month - 1 });
    try {
      const { data, error: loadError } = await supabase
        .from("literature_records")
        .select("*")
        .order("record_date", { ascending: false })
        .limit(600);
      if (loadError) throw loadError;
      setRecords((data || []) as LiteratureRecord[]);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load, tick]);

  const todayRecord = useMemo(() => records.find((r) => r.record_date === today) || null, [records, today]);
  const streak = useMemo(() => (today ? computeStreak(records.map((r) => r.record_date), today) : 0), [records, today]);
  const currentStats = useMemo(() => (today ? monthLitStats(records, monthKey(today)) : { total: 0, normal: 0, usedMakeups: 0 }), [records, today]);

  function openToday() {
    if (!today) return;
    if (todayRecord) {
      setModalState({ mode: "edit", record: todayRecord });
      setFormTitle(todayRecord.title);
      setFormId(todayRecord.literature_id);
      setFormNote(todayRecord.makeup_note || "");
    } else {
      setModalState({ mode: "add", date: today });
      setFormTitle("");
      setFormId("");
      setFormNote("");
    }
    setFormError("");
  }

  function openEdit(record: LiteratureRecord) {
    setModalState({ mode: "edit", record });
    setFormTitle(record.title);
    setFormId(record.literature_id);
    setFormNote(record.makeup_note || "");
    setFormError("");
  }

  function openMakeup(date: string) {
    if (!today) return;
    const eligible = checkMakeupEligibility(date, today, records);
    if (!eligible.allowed) {
      notifyToast(eligible.reason || "这一天不能补卡。", "info");
      return;
    }
    setModalState({ mode: "makeup", date });
    setFormTitle("");
    setFormId("");
    setFormNote("");
    setFormError("");
  }

  function onDayClick(date: string, status: ReturnType<typeof calendarDayStatus>) {
    if (!today) return;
    const record = records.find((r) => r.record_date === date);
    if (record) {
      openEdit(record);
      return;
    }
    if (date === today) {
      openToday();
      return;
    }
    if (status === "missed") {
      const eligible = checkMakeupEligibility(date, today, records);
      if (eligible.allowed) openMakeup(date);
      else notifyToast(eligible.reason || "这一天不能补卡。", "info");
    }
  }

  async function submitRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modalState || saving) return;
    setFormError("");
    const title = formTitle.trim();
    const literatureId = formId.trim();
    if (!title) {
      setFormError("请填写文献题目。");
      return;
    }
    if (!literatureId) {
      setFormError("请填写文献 ID 号（如 DOI、PMID 或你自己的编号）。");
      return;
    }
    if (modalState.mode === "makeup" && !formNote.trim()) {
      setFormError("补卡必须填写一句备注，写下这次补记的缘由或提醒。");
      return;
    }
    setSaving(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      let resultError: unknown = null;
      if (modalState.mode === "add") {
        const res = await supabase.from("literature_records").insert({
          user_id: user.id,
          record_date: modalState.date,
          title,
          literature_id: literatureId,
          is_makeup: false,
          makeup_note: null,
        });
        resultError = res.error;
      } else if (modalState.mode === "makeup") {
        const res = await supabase.from("literature_records").insert({
          user_id: user.id,
          record_date: modalState.date,
          title,
          literature_id: literatureId,
          is_makeup: true,
          makeup_note: formNote.trim(),
        });
        resultError = res.error;
      } else {
        const update: { title: string; literature_id: string; makeup_note?: string } = { title, literature_id: literatureId };
        if (modalState.record.is_makeup) update.makeup_note = formNote.trim();
        const res = await supabase.from("literature_records").update(update).eq("id", modalState.record.id).eq("user_id", user.id);
        resultError = res.error;
      }
      if (resultError) throw resultError;
      notifyToast(
        modalState.mode === "makeup" ? "补卡成功，这一天重新连上了。" : modalState.mode === "edit" ? "文献记录已更新。" : "今日文献已记录，自动完成打卡。",
        "success",
      );
      setModalState(null);
      setTick((v) => v + 1);
    } catch (err) {
      setFormError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const { error: deleteError } = await supabase.from("literature_records").delete().eq("id", deleteTarget.id);
      if (deleteError) throw deleteError;
      notifyToast("这条文献记录已删除。", "success");
      setDeleteTarget(null);
      setTick((v) => v + 1);
    } catch (err) {
      notifyToast(`删除失败：${messageOf(err)}`, "error");
    } finally {
      setDeleting(false);
    }
  }

  const calendarCells = viewMonth ? monthGrid(viewMonth.year, viewMonth.monthIndex) : [];
  const viewKey = viewMonth ? `${viewMonth.year}-${String(viewMonth.monthIndex + 1).padStart(2, "0")}` : "";
  const viewUsed = viewMonth ? monthLitStats(records, viewKey).usedMakeups : 0;

  function canMakeupOn(date: string): boolean {
    return Boolean(today && checkMakeupEligibility(date, today, records).allowed);
  }

  return (
    <>
      <PageHeader
        kicker="LITERATURE LOG · 每日文献"
        title="每天一篇，留下阅读的轨迹。"
        description="不保存原文，也不做翻译评分。只记下日期、文献题目和 ID，让连续性替你看见积累。当天有记录即视为打卡。"
        actions={
          <button type="button" className="btn btn-primary btn-lg" onClick={openToday} disabled={!today || loading}>
            {todayRecord ? <Pencil size={16} /> : <Plus size={16} />}
            {todayRecord ? "编辑今日文献" : "记录今日文献"}
          </button>
        }
      />

      {loading && !today ? (
        <div className="panel">
          <LoadingBlock label="正在翻开你的文献打卡…" />
        </div>
      ) : error ? (
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>读取文献记录失败：</strong>
              {error}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setTick((v) => v + 1)}>
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : (
        <>
          <section className="lit-stats animate-enter" aria-label="文献打卡统计">
            <div className="lit-stat panel">
              <span className="lit-stat-icon clay">
                <Flame size={19} />
              </span>
              <div>
                <p>连续打卡</p>
                <strong>
                  {streak}
                  <small> 天</small>
                </strong>
              </div>
              <span className="lit-stat-note">{streak > 0 ? "连续性正在生长" : "从今天开始"}</span>
            </div>
            <div className="lit-stat panel">
              <span className="lit-stat-icon sage">
                <BookMarked size={19} />
              </span>
              <div>
                <p>本月已打卡</p>
                <strong>
                  {currentStats.total}
                  <small> 次</small>
                </strong>
              </div>
              <span className="lit-stat-note">含补卡</span>
            </div>
            <div className="lit-stat panel">
              <span className="lit-stat-icon amber">
                <CalendarDays size={19} />
              </span>
              <div>
                <p>本月补卡已用</p>
                <strong>
                  {currentStats.usedMakeups}
                  <small> / 2 次</small>
                </strong>
              </div>
              <span className="lit-stat-note">每月最多 2 次</span>
            </div>
          </section>

          <div className="lit-layout animate-enter-delay">
            <section className="panel calendar-panel">
              <div className="calendar-head">
                <div>
                  <p className="section-eyebrow">CHECK-IN CALENDAR</p>
                  <h2 className="section-title">打卡日历</h2>
                </div>
                <div className="calendar-nav">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="上一个月"
                    onClick={() => viewMonth && setViewMonth(shiftMonth(viewMonth.year, viewMonth.monthIndex, -1))}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <span className="calendar-month">{viewMonth ? monthLabel(viewMonth.year, viewMonth.monthIndex) : ""}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="下一个月"
                    onClick={() => viewMonth && setViewMonth(shiftMonth(viewMonth.year, viewMonth.monthIndex, 1))}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>

              <div className="calendar-weekdays" aria-hidden="true">
                {WEEKDAY_LABELS.map((label) => (
                  <span key={label}>{label.replace("周", "")}</span>
                ))}
              </div>
              <div className="calendar-grid" role="grid" aria-label={`${viewMonth ? monthLabel(viewMonth.year, viewMonth.monthIndex) : ""}打卡日历`}>
                {calendarCells.map((date, idx) => {
                  if (!date) return <div key={`empty-${idx}`} className="cal-empty" aria-hidden="true" />;
                  const status = calendarDayStatus(date, today, records);
                  const rec = records.find((r) => r.record_date === date);
                  const isToday = date === today;
                  const makeupAllowed = status === "missed" && canMakeupOn(date);
                  const interactive = Boolean(rec || isToday || (status === "missed" && date <= today));
                  const label =
                    status === "normal" ? "已打卡" : status === "makeup" ? "补卡" : status === "today-empty" ? "今天 · 待记录" : status === "future" ? "未来" : makeupAllowed ? "漏卡 · 可补" : "未打卡";
                  const content = (
                    <>
                      <span className="cal-day-number">{Number(date.slice(8))}</span>
                      <span className="cal-day-state">{status === "normal" ? <Check size={12} /> : status === "makeup" ? "补" : status === "today-empty" ? "记" : status === "missed" ? (makeupAllowed ? "补" : "·") : ""}</span>
                      {status === "missed" && !makeupAllowed ? <span className="cal-missed-dot" aria-hidden="true" /> : null}
                    </>
                  );
                  const className = `cal-day status-${status} ${makeupAllowed ? "can-makeup" : ""} ${isToday ? "is-today" : ""} ${interactive ? "is-interactive" : ""}`;
                  if (status === "future") {
                    return (
                      <div key={date} className={className} role="gridcell" aria-label={`${formatZhDate(date)} 未来`}>
                        {content}
                      </div>
                    );
                  }
                  return (
                    <button
                      key={date}
                      type="button"
                      role="gridcell"
                      className={className}
                      aria-label={`${formatZhDate(date)} ${label}`}
                      title={`${formatZhDate(date)} · ${label}${rec ? ` · ${rec.title}` : ""}${status === "missed" && !makeupAllowed ? ` · ${checkMakeupEligibility(date, today, records).reason || "不可补卡"}` : ""}`}
                      onClick={() => onDayClick(date, status)}
                    >
                      {content}
                    </button>
                  );
                })}
              </div>

              <div className="calendar-legend">
                <span>
                  <i className="legend-dot normal" /> 已打卡
                </span>
                <span>
                  <i className="legend-dot makeup" /> 补卡
                </span>
                <span>
                  <i className="legend-dot missed" /> 未打卡
                </span>
                <span>
                  <i className="legend-dot today" /> 今天
                </span>
              </div>

              <div className="calendar-rules">
                <div>
                  <p className="calendar-rules-title">补卡规则</p>
                  <ul>
                    <li>每月最多补卡 2 次，仅限最近 7 天内的漏卡；</li>
                    <li>补卡必须填写一句备注，当天记录则无需备注；</li>
                    <li>补卡成功后，连续打卡天数不会中断。</li>
                  </ul>
                </div>
                <div className="makeup-meter" aria-label={`${viewMonth ? monthLabel(viewMonth.year, viewMonth.monthIndex) : ""}补卡已用 ${viewUsed} / 2`}>
                  <span>该月补卡已用</span>
                  <strong>
                    {viewUsed}
                    <small> / 2</small>
                  </strong>
                  <div className="makeup-meter-dots" aria-hidden="true">
                    <i className={viewUsed >= 1 ? "used" : ""} />
                    <i className={viewUsed >= 2 ? "used" : ""} />
                  </div>
                </div>
              </div>
              {viewMonth && viewKey !== monthKey(today) ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm calendar-today-btn"
                  onClick={() => {
                    const t = getYearMonth(today);
                    setViewMonth({ year: t.year, monthIndex: t.monthIndex });
                  }}
                >
                  回到本月
                </button>
              ) : null}
            </section>

            <section className="panel records-panel">
              <div className="section-head records-head">
                <div>
                  <p className="section-eyebrow">READING LOG</p>
                  <h2 className="section-title">文献记录</h2>
                  <p className="section-subtitle">按日期倒序 · 共 {records.length} 条</p>
                </div>
                <span className="records-hint">点击日期格子可编辑或补卡</span>
              </div>

              {records.length === 0 ? (
                <EmptyState
                  icon={<BookMarked size={22} />}
                  title="今天还没有文献记录"
                  description="不需要写成读后感。只留下题目和 ID 的一条轻量记录，就能完成今天的打卡。"
                >
                  <button type="button" className="btn btn-primary btn-sm" onClick={openToday}>
                    <Plus size={14} /> 记录今日文献
                  </button>
                </EmptyState>
              ) : (
                <div className="records-list">
                  {records.map((rec) => (
                    <article className={`lit-record ${rec.is_makeup ? "is-makeup" : ""}`} key={rec.id}>
                      <div className="lit-date">
                        <strong>{rec.record_date.slice(5).replace("-", ".")}</strong>
                        <span>{rec.record_date.slice(0, 4)}</span>
                      </div>
                      <div className="lit-record-main">
                        <div className="lit-record-badges">
                          {rec.record_date === today ? <span className="tag tag-clay">今天</span> : null}
                          {rec.is_makeup ? <span className="tag tag-amber">补卡</span> : <span className="tag">已打卡</span>}
                        </div>
                        <h3>{rec.title}</h3>
                        <p className="lit-record-id">
                          <span>文献 ID</span>
                          <code>{rec.literature_id}</code>
                        </p>
                        {rec.is_makeup && rec.makeup_note ? <p className="lit-makeup-note">“{rec.makeup_note}”</p> : null}
                      </div>
                      <div className="lit-record-actions">
                        <button type="button" className="icon-btn" onClick={() => openEdit(rec)} aria-label={`编辑 ${rec.title}`} title="编辑记录">
                          <Pencil size={14} />
                        </button>
                        <button type="button" className="icon-btn" onClick={() => setDeleteTarget(rec)} aria-label={`删除 ${rec.title}`} title="删除记录">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      <LiteratureLeaderboard refreshKey={tick} />

      <Modal
        open={modalState !== null}
        onClose={() => !saving && setModalState(null)}
        title={modalState?.mode === "makeup" ? "补记一篇文献" : modalState?.mode === "edit" ? "编辑文献记录" : "记录今日文献"}
        description={
          modalState?.mode === "makeup"
            ? `${formatZhDate(modalState.date, { year: true, weekday: true })} · 补卡会占用该月 1 次额度，请填写一句备注。`
            : modalState?.mode === "edit"
              ? "只修改题目、文献 ID 或补卡备注；日期保持不变。"
              : `${today ? formatZhDate(today, { year: true, weekday: true }) : ""} · 保存后自动完成今日打卡。`
        }
        footer={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setModalState(null)} disabled={saving}>
              取消
            </button>
            <button type="submit" form="literature-form" className="btn btn-primary btn-sm" disabled={saving}>
              {saving ? <Spinner /> : <Check size={14} />}
              {saving ? "保存中…" : modalState?.mode === "makeup" ? "确认补卡" : modalState?.mode === "edit" ? "保存修改" : "保存并打卡"}
            </button>
          </>
        }
      >
        <form id="literature-form" onSubmit={submitRecord} noValidate>
          <div className="field">
            <label className="label" htmlFor="lit-title">
              文献题目
            </label>
            <input
              id="lit-title"
              className="input"
              value={formTitle}
              onChange={(event) => setFormTitle(event.target.value)}
              placeholder="粘贴或输入今天的文献题目"
              maxLength={400}
              disabled={saving}
              autoFocus
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="lit-id">
              文献 ID 号
            </label>
            <input
              id="lit-id"
              className="input"
              value={formId}
              onChange={(event) => setFormId(event.target.value)}
              placeholder="例如 DOI、PMID，或你习惯使用的编号"
              maxLength={200}
              disabled={saving}
            />
            <p className="hint">不保存原文与译文，也不会上传 PDF。仅记录题目与 ID，便于之后找回。</p>
          </div>
          {modalState?.mode === "makeup" || (modalState?.mode === "edit" && modalState.record.is_makeup) ? (
            <div className="field">
              <label className="label" htmlFor="lit-note">
                补卡备注 <span className="label-required">必填</span>
              </label>
              <textarea
                id="lit-note"
                className="textarea"
                style={{ minHeight: 82 }}
                value={formNote}
                onChange={(event) => setFormNote(event.target.value)}
                placeholder="用一句话写下这次补记的缘由或提醒…"
                maxLength={600}
                disabled={saving}
              />
              <p className="hint">一句就够。备注只属于你的个人记录，用于回首时想起这一天。</p>
            </div>
          ) : null}
          {formError ? (
            <div className="notice notice-error" style={{ marginTop: 8 }} role="alert">
              {formError}
            </div>
          ) : null}
        </form>
      </Modal>

      <Modal
        open={deleteTarget !== null}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="删除这条文献记录？"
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
            <p>将删除 {formatZhDate(deleteTarget.record_date, { year: true, weekday: true })} 的记录：</p>
            <strong>{deleteTarget.title}</strong>
            <p className="hint">
              若这是今天或连续记录中的一天，删除后对应日期会回到未打卡状态，连续打卡天数也会重新计算。{deleteTarget.is_makeup ? "该月已用的补卡次数会相应释放 1 次。" : ""}
            </p>
          </div>
        ) : null}
      </Modal>
    </>
  );
}

function getYearMonth(date: string): { year: number; monthIndex: number } {
  return { year: Number(date.slice(0, 4)), monthIndex: Number(date.slice(5, 7)) - 1 };
}
