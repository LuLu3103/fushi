"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  BookMarked,
  BookOpen,
  Check,
  Layers,
  Mic,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { LoadingBlock, Notice } from "@/components/ui";
import type { LiteratureRecord } from "@/lib/types";
import {
  addDays,
  computeStreak,
  formatZhDate,
  monthKey,
  monthLitStats,
  shanghaiDate,
  truncateText,
  weekDates,
  WEEKDAY_LABELS,
} from "@/lib/study";

type LitRecord = Pick<LiteratureRecord, "id" | "record_date" | "is_makeup" | "title">;
type SpeakingSummary = { id: string; created_at: string };
type MockSummary = { id: string; status: string; started_at: string; completed_at: string | null };

type Activity = {
  flash: Record<string, number>;
  literature: Record<string, number>;
  speaking: Record<string, number>;
  mock: Record<string, number>;
};

type DashData = {
  today: string;
  week: string[];
  due: number;
  totalCards: number;
  records: LitRecord[];
  attempts: SpeakingSummary[];
  sessions: MockSummary[];
  activity: Activity;
};

type ModuleKey = "flash" | "literature" | "speaking" | "mock";

const MODULE_META: Record<ModuleKey, { label: string; icon: LucideIcon; href: string; tint: string }> = {
  flash: { label: "闪卡", icon: Layers, href: "/textbook/review", tint: "sage" },
  literature: { label: "文献", icon: BookMarked, href: "/literature", tint: "clay" },
  speaking: { label: "口语", icon: Mic, href: "/speaking", tint: "amber" },
  mock: { label: "模拟", icon: Timer, href: "/interview/mock", tint: "pine" },
};

function bump(map: Record<string, number>, date: string) {
  map[date] = (map[date] || 0) + 1;
}

function greetingForNow(): { greeting: string; hour: number } {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", hour: "2-digit", hourCycle: "h23" }).format(new Date()),
  );
  if (hour < 5) return { greeting: "夜深了", hour };
  if (hour < 9) return { greeting: "清晨好", hour };
  if (hour < 12) return { greeting: "上午好", hour };
  if (hour < 14) return { greeting: "午间好", hour };
  if (hour < 18) return { greeting: "午后好", hour };
  return { greeting: "晚上好", hour };
}

export default function DashboardPage() {
  const [data, setData] = useState<DashData | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const now = useMemo(() => greetingForNow(), []);

  const load = useCallback(async () => {
    setError("");
    const supabase = createClient();
    const today = shanghaiDate(new Date());
    const week = weekDates(today);
    const [dueRes, totalRes, litRes, speakRes, mockRes, reviewsRes] = await Promise.all([
      supabase.from("flashcards").select("card_id", { count: "exact", head: true }).lte("next_review_date", today),
      supabase.from("flashcards").select("card_id", { count: "exact", head: true }),
      supabase
        .from("literature_records")
        .select("id,record_date,is_makeup,title")
        .order("record_date", { ascending: false })
        .limit(500),
      supabase.from("speaking_attempts").select("id,created_at").order("created_at", { ascending: false }).limit(300),
      supabase
        .from("mock_sessions")
        .select("id,status,started_at,completed_at")
        .order("started_at", { ascending: false })
        .limit(100),
      supabase
        .from("flashcard_reviews")
        .select("id,review_date")
        .gte("review_date", week[0])
        .lte("review_date", week[6])
        .limit(1000),
    ]);

    const firstError = dueRes.error || totalRes.error || litRes.error || speakRes.error || mockRes.error || reviewsRes.error;
    if (firstError) throw firstError;

    const records = (litRes.data || []) as LitRecord[];
    const attempts = (speakRes.data || []) as SpeakingSummary[];
    const sessions = (mockRes.data || []) as MockSummary[];
    const activity: Activity = { flash: {}, literature: {}, speaking: {}, mock: {} };
    for (const r of records) bump(activity.literature, r.record_date);
    for (const a of attempts) bump(activity.speaking, shanghaiDate(a.created_at));
    for (const s of sessions) {
      if (s.status === "completed" && s.completed_at) bump(activity.mock, shanghaiDate(s.completed_at));
    }
    for (const r of reviewsRes.data || []) bump(activity.flash, r.review_date);

    setData({
      today,
      week,
      due: dueRes.count || 0,
      totalCards: totalRes.count || 0,
      records,
      attempts,
      sessions,
      activity,
    });
  }, []);

  useEffect(() => {
    let alive = true;
    load()
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : "读取学习记录失败。");
      });
    return () => {
      alive = false;
    };
  }, [load, tick]);

  if (!data && !error) {
    return (
      <>
        <div className="page-head">
          <div>
            <p className="page-kicker">今日学习 · DAILY RHYTHM</p>
            <h1 className="page-title">{now.greeting}，今天也向前一步。</h1>
            <p className="page-desc">正在整理你的今日任务与本周节奏…</p>
          </div>
        </div>
        <div className="panel">
          <LoadingBlock label="正在整理你的学习日常…" />
        </div>
      </>
    );
  }

  if (error || !data) {
    return (
      <>
        <div className="page-head">
          <div>
            <p className="page-kicker">今日学习 · DAILY RHYTHM</p>
            <h1 className="page-title">今天，也向前一步。</h1>
          </div>
        </div>
        <Notice tone="error">
          <div>
            <strong>读取学习记录失败。</strong> {error} 请确认已执行数据库迁移并登录了正确账号。
            <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setTick((v) => v + 1)}>
              重试
            </button>
          </div>
        </Notice>
      </>
    );
  }

  const { today, week, due, totalCards, records, attempts, sessions } = data;
  const todayLit = records.some((r) => r.record_date === today);
  const todaySpoken = attempts.some((a) => shanghaiDate(a.created_at) === today);
  const todayMock = sessions.some((s) => s.status === "completed" && s.completed_at && shanghaiDate(s.completed_at) === today);
  const flashDone = totalCards > 0 && due === 0;
  const completedCount = [flashDone, todayLit, todaySpoken, todayMock].filter(Boolean).length;
  const streak = computeStreak(records.map((r) => r.record_date), today);
  const month = monthKey(today);
  const litStats = monthLitStats(records, month);
  const weekEnd = week[6];
  const weekStart = week[0];
  const weeklyCompleted = (Object.keys(data.activity) as ModuleKey[]).reduce((sum, key) => {
    return sum + week.filter((d) => d >= weekStart && d <= weekEnd && (data.activity[key][d] || 0) > 0).length;
  }, 0);
  const latestRecord = records[0];
  const latestAttempt = attempts[0];

  const tasks: {
    key: ModuleKey;
    title: string;
    done: boolean;
    metric: string;
    unit: string;
    desc: string;
    href: string;
    cta: string;
    icon: LucideIcon;
  }[] = [
    {
      key: "flash",
      title: "教材闪卡",
      done: flashDone,
      metric: totalCards === 0 ? "—" : String(due),
      unit: totalCards === 0 ? "还没有闪卡" : due > 0 ? "张待复习" : "今日已清空",
      desc:
        totalCards === 0
          ? "在教材阅读页把重点加入闪卡，第一张卡就会出现在这里。"
          : due > 0
            ? "先回忆，再翻面；不会的卡会留在今天队尾再见一次。"
            : "今天的复习队列已清空，明天继续保持这个节奏。",
      href: totalCards === 0 ? "/textbook" : "/textbook/review",
      cta: totalCards === 0 ? "去教材添加" : due > 0 ? "开始复习" : "查看闪卡",
      icon: Layers,
    },
    {
      key: "literature",
      title: "文献打卡",
      done: todayLit,
      metric: todayLit ? "已打卡" : "未打卡",
      unit: todayLit ? "今日一篇已记下" : "只差一条记录",
      desc: todayLit ? `今天记录了《${truncateText(latestRecord?.title || "", 24)}》。` : "不保存原文，只留下日期、题目和文献 ID，轻量但连续。",
      href: "/literature",
      cta: todayLit ? "查看月历" : "记录今日文献",
      icon: BookMarked,
    },
    {
      key: "speaking",
      title: "英语口语",
      done: todaySpoken,
      metric: todaySpoken ? "已练习" : "待开口",
      unit: todaySpoken ? "今天的表达已留下" : "一题也算进步",
      desc: todaySpoken ? "回看反馈，把好用的一句收藏进表达积累。" : "写一段英文回答，获得内容完整性与连贯性反馈。",
      href: "/speaking",
      cta: todaySpoken ? "继续练一题" : "选一道口语题",
      icon: Mic,
    },
    {
      key: "mock",
      title: "模拟面试",
      done: todayMock,
      metric: todayMock ? "已模拟" : "未开始",
      unit: todayMock ? "今天的实战已完成" : "3–10 题 · 3 轮追问",
      desc: todayMock ? "去复盘页看看追问中的卡点，下一次会更稳。" : "选好题数与追问风格，在计时里把知识讲清楚。",
      href: todayMock ? "/interview/mock" : "/interview/mock",
      cta: todayMock ? "查看历史复盘" : "开始模拟",
      icon: Timer,
    },
  ];

  const weekdayToday = WEEKDAY_LABELS[week.indexOf(today)];
  const dateLabel = formatZhDate(today, { year: true, month: "long", weekday: true });
  const completedPct = Math.round((completedCount / 4) * 100);

  function heatLevel(key: ModuleKey, date: string): number {
    const n = data!.activity[key][date] || 0;
    if (n <= 0) return 0;
    if (key === "flash") return n >= 4 ? 3 : n >= 2 ? 2 : 1;
    return n >= 2 ? 2 : 1;
  }

  return (
    <>
      <section className="dash-hero animate-enter">
        <div className="dash-hero-main">
          <p className="hero-kicker">
            DAILY RHYTHM <span>·</span> {dateLabel}
          </p>
          <h1>
            {now.greeting}，
            <br />
            把今天的复习，落在具体处。
          </h1>
          <p className="hero-desc">四个模块，各自生长。不必样样满分，只需要今天有一步是扎实的。</p>
          <div className="hero-actions">
            <Link href={totalCards === 0 ? "/textbook" : "/textbook/review"} className="btn btn-gold btn-lg">
              {totalCards === 0 ? "去教材选第一张闪卡" : due > 0 ? `复习 ${due} 张待学卡` : "打开闪卡复习"}
              <ArrowRight size={16} />
            </Link>
            <Link href="/textbook" className="btn btn-hero-ghost btn-lg">
              <BookOpen size={16} /> 继续读教材
            </Link>
          </div>
        </div>
        <div className="dash-hero-side">
          <div className="progress-ring" style={{ ["--progress" as string]: `${completedPct * 3.6}deg` }} aria-label={`今日完成 ${completedCount} / 4 项`}>
            <div className="progress-ring-inner">
              <strong>
                {completedCount}
                <span>/4</span>
              </strong>
              <small>今日完成</small>
            </div>
          </div>
          <div className="hero-side-copy">
            <p className="hero-side-title">今天的小节奏</p>
            <p>
              {completedCount === 4
                ? "四件事都已完成。把这份稳定感，留给明天。"
                : completedCount === 0
                  ? "从最轻的一件开始就好，首页只做汇总，不强制统一打卡。"
                  : `已经完成了 ${completedCount} 件，挑一件现在最想做的继续。`}
            </p>
            <div className="hero-mini-stats">
              <div>
                <strong>{streak}</strong>
                <span>连续打卡 · 天</span>
              </div>
              <div>
                <strong>{weeklyCompleted}</strong>
                <span>本周学习印记</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="dash-section animate-enter-delay">
        <div className="section-head">
          <div>
            <p className="section-eyebrow">TODAY&apos;S FOUR</p>
            <h2 className="section-title">今日任务</h2>
            <p className="section-subtitle">独立完成、独立记录。每张卡片都可以直接进入对应模块。</p>
          </div>
          <span className="dash-date-pill">{weekdayToday} · 今日</span>
        </div>

        <div className="task-grid">
          {tasks.map((task) => {
            const Icon = task.icon;
            return (
              <article key={task.key} className={`task-card panel ${task.done ? "is-done" : ""}`}>
                <div className="task-top">
                  <span className={`task-icon task-icon-${task.key}`}>
                    <Icon size={17} strokeWidth={1.8} />
                  </span>
                  <span className={`task-status ${task.done ? "done" : "todo"}`}>
                    {task.done ? (
                      <>
                        <Check size={11} strokeWidth={2.4} /> 已完成
                      </>
                    ) : (
                      "待完成"
                    )}
                  </span>
                </div>
                <h3>{task.title}</h3>
                <p className="task-metric">
                  {task.metric}
                  <small>{task.unit}</small>
                </p>
                <p className="task-desc">{task.desc}</p>
                <Link href={task.href} className="task-link">
                  {task.cta} <ArrowUpRight size={14} />
                </Link>
              </article>
            );
          })}
        </div>
      </section>

      <div className="dash-lower animate-enter-delay">
        <section className="panel weekly-panel">
          <div className="section-head">
            <div>
              <p className="section-eyebrow">WEEK AT A GLANCE</p>
              <h2 className="section-title">本周学习概览</h2>
              <p className="section-subtitle">有学习发生的那一天，就留下一个印记。颜色越深，次数越多。</p>
            </div>
            <span className="weekly-range">{week[0].slice(5).replace("-", ".")} — {week[6].slice(5).replace("-", ".")}</span>
          </div>
          <div className="weekly-board" role="table" aria-label="本周四模块学习热力图">
            <div className="weekly-row weekly-head-row" role="row">
              <span className="weekly-row-label" role="columnheader">
                模块 / 日
              </span>
              {week.map((date, i) => (
                <span key={date} className={`weekly-day-head ${date === today ? "is-today" : ""}`} role="columnheader">
                  {WEEKDAY_LABELS[i]}
                  <small>{date.slice(8)}</small>
                </span>
              ))}
            </div>
            {(Object.keys(MODULE_META) as ModuleKey[]).map((key) => {
              const meta = MODULE_META[key];
              const Icon = meta.icon;
              return (
                <div className="weekly-row" role="row" key={key}>
                  <Link href={meta.href} className="weekly-row-label weekly-row-link" role="rowheader">
                    <Icon size={14} /> {meta.label}
                  </Link>
                  {week.map((date) => {
                    const level = heatLevel(key, date);
                    const count = data.activity[key][date] || 0;
                    const future = date > today;
                    return (
                      <Link
                        href={meta.href}
                        key={date}
                        className={`heat-cell level-${level} ${date === today ? "is-today" : ""} ${future ? "is-future" : ""}`}
                        title={`${formatZhDate(date)} · ${meta.label}${count ? ` · ${count} 次` : " · 暂无记录"}`}
                        role="cell"
                        aria-label={`${formatZhDate(date)} ${meta.label} ${count} 次`}
                      >
                        {level > 0 ? count : ""}
                      </Link>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <div className="weekly-foot">
            <span>
              <i className="heat-legend level-0" /> 暂无
            </span>
            <span>
              <i className="heat-legend level-1" /> 有记录
            </span>
            <span>
              <i className="heat-legend level-2" /> 多一些
            </span>
            <span>
              <i className="heat-legend level-3" /> 很扎实
            </span>
            <span className="weekly-foot-note">今天 {today.slice(5).replace("-", "/")}</span>
          </div>
        </section>

        <div className="dash-side-col">
          <section className="panel streak-panel">
            <div className="streak-top">
              <div>
                <p className="section-eyebrow">READING STREAK</p>
                <h2 className="section-title">连续打卡</h2>
              </div>
              <span className="streak-seal">阅</span>
            </div>
            <p className="streak-number">
              {streak}
              <span>天</span>
            </p>
            <p className="streak-desc">
              {streak === 0
                ? "从今天的一条文献记录开始，连续的第一天就有了。"
                : streak >= 7
                  ? "一周以上的连续记录，已经在为复试积累自己的文献地图。"
                  : "保持轻量记录，连续性会慢慢长出来。"}
            </p>
            <div className="streak-stats">
              <div>
                <span>本月已打卡</span>
                <strong>{litStats.total} 次</strong>
              </div>
              <div>
                <span>本月补卡已用</span>
                <strong>{litStats.usedMakeups} / 2</strong>
              </div>
            </div>
            <Link href="/literature" className="link-quiet">
              打开文献打卡日历 <ArrowRight size={13} style={{ display: "inline", verticalAlign: "-2px" }} />
            </Link>
          </section>

          <section className="panel map-panel">
            <div className="section-head" style={{ marginBottom: 12 }}>
              <div>
                <p className="section-eyebrow">QUICK ACCESS</p>
                <h2 className="section-title">四个模块入口</h2>
              </div>
            </div>
            <div className="quick-link-grid">
              <Link href="/textbook" className="quick-link">
                <BookOpen size={15} /> 教材精读 <ArrowUpRight size={13} />
              </Link>
              <Link href="/literature" className="quick-link">
                <BookMarked size={15} /> 文献打卡 <ArrowUpRight size={13} />
              </Link>
              <Link href="/speaking" className="quick-link">
                <Mic size={15} /> 口语练习 <ArrowUpRight size={13} />
              </Link>
              <Link href="/interview/mock" className="quick-link">
                <Timer size={15} /> 模拟面试 <ArrowUpRight size={13} />
              </Link>
            </div>
            <p className="map-note">
              {latestAttempt
                ? `最近一次口语练习：${formatZhDate(shanghaiDate(latestAttempt.created_at), { month: "short" })}，继续保持表达的手感。`
                : "还没有口语练习记录。第一题可以很短，先让表达发生。"}
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
