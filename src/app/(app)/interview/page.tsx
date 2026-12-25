"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  BookmarkX,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  FileJson,
  HelpCircle,
  Search,
  Upload,
  X,
} from "lucide-react";
import Markdown from "@/components/Markdown";
import Modal from "@/components/Modal";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner, Tag } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { DIFFICULTY_LABELS, FAMILIARITY, INTERVIEW_CATEGORIES, type Familiarity } from "@/lib/constants";
import type { InterviewProgress, InterviewQuestion } from "@/lib/types";

type ImportIssue = { index: number; kind: "error" | "skip"; message: string; question: string };
type ImportValid = {
  index: number;
  category: string;
  question: string;
  reference_answer: string;
  keywords: string[];
  difficulty: number;
  tags: string[];
};
type ImportPreview = { total: number; valid: ImportValid[]; issues: ImportIssue[] };

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

function normalizeKey(category: string, question: string): string {
  return `${category.trim()}\u0000${question.replace(/\s+/g, " ").trim().toLowerCase()}`;
}

function parseImport(text: string, existing: InterviewQuestion[]): ImportPreview {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("不是合法的 JSON。请检查引号、逗号和括号是否完整。");
  }
  const root = raw as { items?: unknown } | unknown[];
  const items = Array.isArray(root) ? root : Array.isArray(root?.items) ? root.items : null;
  if (!items) throw new Error("JSON 顶层应为数组，或包含 items 数组的对象。");
  if (items.length > 200) throw new Error("一次最多预览并导入 200 道题，请分批导入。");
  const categorySet = new Set<string>(INTERVIEW_CATEGORIES);
  const seen = new Set(existing.map((q) => normalizeKey(q.category, q.question)));
  const valid: ImportValid[] = [];
  const issues: ImportIssue[] = [];

  items.forEach((item, index) => {
    const position = index + 1;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      issues.push({ index: position, kind: "error", message: "这一项不是对象。", question: "" });
      return;
    }
    const obj = item as Record<string, unknown>;
    const category = typeof obj.category === "string" ? obj.category.trim() : "";
    const question = typeof obj.question === "string" ? obj.question.trim() : "";
    const referenceAnswer = typeof obj.reference_answer === "string" ? obj.reference_answer.trim() : "";
    const previewQuestion = question || "（缺少题目）";
    if (!categorySet.has(category)) {
      issues.push({ index: position, kind: "error", message: `category 必须是：${INTERVIEW_CATEGORIES.join("、")}。`, question: previewQuestion });
      return;
    }
    if (!question || question.length > 2000) {
      issues.push({ index: position, kind: "error", message: "question 不能为空，且不超过 2000 字。", question: previewQuestion });
      return;
    }
    if (!referenceAnswer || referenceAnswer.length > 8000) {
      issues.push({ index: position, kind: "error", message: "reference_answer 不能为空，且不超过 8000 字。", question: previewQuestion });
      return;
    }
    const rawKeywords = obj.keywords ?? [];
    const rawTags = obj.tags ?? [];
    if (!Array.isArray(rawKeywords) || rawKeywords.some((v) => typeof v !== "string")) {
      issues.push({ index: position, kind: "error", message: "keywords 应为字符串数组。", question: previewQuestion });
      return;
    }
    if (!Array.isArray(rawTags) || rawTags.some((v) => typeof v !== "string")) {
      issues.push({ index: position, kind: "error", message: "tags 应为字符串数组。", question: previewQuestion });
      return;
    }
    const difficulty = obj.difficulty === undefined ? 2 : Number(obj.difficulty);
    if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5) {
      issues.push({ index: position, kind: "error", message: "difficulty 应为 1–5 的整数。", question: previewQuestion });
      return;
    }
    const keywords = rawKeywords.map((v) => String(v).trim()).filter(Boolean).slice(0, 12);
    const tags = rawTags.map((v) => String(v).trim()).filter(Boolean).slice(0, 12);
    const key = normalizeKey(category, question);
    if (seen.has(key)) {
      issues.push({ index: position, kind: "skip", message: "题库中已有相同题目或本文件内重复，将跳过。", question: previewQuestion });
      return;
    }
    seen.add(key);
    valid.push({ index: position, category, question, reference_answer: referenceAnswer, keywords, difficulty, tags });
  });

  return { total: items.length, valid, issues };
}

export default function InterviewPage() {
  const supabase = useMemo(() => createClient(), []);
  const [questions, setQuestions] = useState<InterviewQuestion[]>([]);
  const [progress, setProgress] = useState<Record<string, InterviewProgress>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [category, setCategory] = useState<string>("全部");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [savingMark, setSavingMark] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importError, setImportError] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [qRes, pRes] = await Promise.all([
        supabase.from("interview_questions").select("*").order("sort_order", { ascending: true }).order("id", { ascending: true }),
        supabase.from("interview_progress").select("question_id,familiarity,in_mistakes,updated_at"),
      ]);
      const firstError = qRes.error || pRes.error;
      if (firstError) throw firstError;
      const qs = (qRes.data || []) as InterviewQuestion[];
      const map: Record<string, InterviewProgress> = {};
      for (const p of (pRes.data || []) as InterviewProgress[]) map[p.question_id] = p;
      setQuestions(qs);
      setProgress(map);
      setSelectedId((prev) => (prev && qs.some((q) => q.id === prev) ? prev : qs[0]?.id || null));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load, tick]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return questions.filter((item) => {
      if (category !== "全部" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.question.toLowerCase().includes(q) ||
        (item.keywords || []).some((k) => k.toLowerCase().includes(q)) ||
        (item.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [questions, category, search]);

  const selected = useMemo(() => questions.find((q) => q.id === selectedId) || null, [questions, selectedId]);
  const selectedProgress = selectedId ? progress[selectedId] : undefined;

  const stats = useMemo(() => {
    let known = 0;
    let fuzzy = 0;
    let unknown = 0;
    let mistakes = 0;
    for (const q of questions) {
      const p = progress[q.id];
      if (!p) continue;
      if (p.familiarity === "known") known += 1;
      if (p.familiarity === "fuzzy") fuzzy += 1;
      if (p.familiarity === "unknown") unknown += 1;
      if (p.in_mistakes) mistakes += 1;
    }
    return { known, fuzzy, unknown, mistakes };
  }, [questions, progress]);

  function chooseCategory(next: string) {
    setCategory(next);
    const q = search.trim().toLowerCase();
    const list = questions.filter((item) => {
      if (next !== "全部" && item.category !== next) return false;
      if (!q) return true;
      return item.question.toLowerCase().includes(q) || (item.keywords || []).some((k) => k.toLowerCase().includes(q));
    });
    if (!selectedId || !list.some((item) => item.id === selectedId)) {
      setSelectedId(list[0]?.id || null);
      setRevealed(false);
    }
  }

  function selectQuestion(id: string) {
    setSelectedId(id);
    setRevealed(false);
  }

  function filterBySearch(value: string) {
    setSearch(value);
    const q = value.trim().toLowerCase();
    const list = questions.filter((item) => {
      if (category !== "全部" && item.category !== category) return false;
      if (!q) return true;
      return item.question.toLowerCase().includes(q) || (item.keywords || []).some((k) => k.toLowerCase().includes(q));
    });
    if (!selectedId || !list.some((item) => item.id === selectedId)) {
      setSelectedId(list[0]?.id || null);
      setRevealed(false);
    }
  }

  async function saveProgress(questionId: string, patch: { familiarity?: Familiarity | null; in_mistakes?: boolean }) {
    if (savingMark) return;
    const current = progress[questionId];
    const nextFamiliarity = patch.familiarity !== undefined ? patch.familiarity : current?.familiarity ?? null;
    const nextMistakes = patch.in_mistakes !== undefined ? patch.in_mistakes : current?.in_mistakes ?? false;
    setSavingMark(questionId);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const { data, error: upsertError } = await supabase
        .from("interview_progress")
        .upsert(
          {
            user_id: user.id,
            question_id: questionId,
            familiarity: nextFamiliarity,
            in_mistakes: nextMistakes,
          },
          { onConflict: "user_id,question_id" },
        )
        .select("question_id,familiarity,in_mistakes,updated_at")
        .single();
      if (upsertError) throw upsertError;
      setProgress((prev) => ({ ...prev, [questionId]: data as InterviewProgress }));
      if (patch.familiarity !== undefined && patch.familiarity !== null) {
        notifyToast(`已标记为“${FAMILIARITY[patch.familiarity].label}”`, "success");
      } else if (patch.in_mistakes !== undefined) {
        notifyToast(patch.in_mistakes ? "已加入错题本" : "已从错题本移除", "success");
      }
    } catch (err) {
      notifyToast(`保存失败：${messageOf(err)}`, "error");
    } finally {
      setSavingMark(null);
    }
  }

  function openImport() {
    setImportOpen(true);
    setImportError("");
    if (!importPreview) setImportText("");
  }

  function resetImportState() {
    setImportOpen(false);
    setImportPreview(null);
    setImportText("");
    setImportError("");
    setImportBusy(false);
  }

  function closeImport() {
    if (importBusy) return;
    resetImportState();
  }

  function buildPreview() {
    setImportError("");
    try {
      if (!importText.trim()) throw new Error("请先粘贴 JSON，或选择一个 .json 文件。");
      setImportPreview(parseImport(importText, questions));
    } catch (err) {
      setImportPreview(null);
      setImportError(messageOf(err));
    }
  }

  async function confirmImport() {
    if (!importPreview || !importPreview.valid.length || importBusy) return;
    setImportBusy(true);
    setImportError("");
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const baseOrder = Math.max(0, ...questions.map((q) => q.sort_order || 0)) + 1;
      const rows = importPreview.valid.map((item, i) => ({
        owner_id: user.id,
        category: item.category,
        question: item.question,
        reference_answer: item.reference_answer,
        keywords: item.keywords,
        difficulty: item.difficulty,
        tags: item.tags,
        sort_order: baseOrder + i,
      }));
      const { data, error: insertError } = await supabase.from("interview_questions").insert(rows).select("*");
      if (insertError) throw insertError;
      const imported = (data || []) as InterviewQuestion[];
      setQuestions((prev) => [...prev, ...imported].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id.localeCompare(b.id)));
      if (!selectedId && imported[0]) setSelectedId(imported[0].id);
      notifyToast(`已导入 ${imported.length} 道题，仅你本人可见。`, "success");
      // 此时 importBusy 仍为 true，closeImport 会提前返回，因此成功时需要直接强制清理弹窗状态。
      resetImportState();
      setTick((v) => v + 1);
    } catch (err) {
      setImportError(`导入失败：${messageOf(err)}`);
    } finally {
      setImportBusy(false);
    }
  }

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { 全部: questions.length };
    for (const c of INTERVIEW_CATEGORIES) counts[c] = questions.filter((q) => q.category === c).length;
    return counts;
  }, [questions]);

  return (
    <>
      <PageHeader
        kicker="QUESTION DRILL · 面试题库"
        title="一题一题，把知识说清楚。"
        description="按分类浏览临床肿瘤学复试常见题。每题可标记“会 / 模糊 / 不会”，把需要反复看的题加入错题本；也可以把自己的 JSON 题库导入进来。"
        actions={
          <>
            <span className="drill-count-pill">
              <Check size={14} /> 已掌握 <strong>{stats.known}</strong> / {questions.length}
            </span>
            <Link href="/interview/mock" className="btn btn-secondary btn-sm">
              去模拟面试 <ChevronRight size={14} />
            </Link>
            <button type="button" className="btn btn-primary btn-sm" onClick={openImport}>
              <Upload size={14} /> 批量导入
            </button>
          </>
        }
      />

      {loading ? (
        <div className="panel">
          <LoadingBlock label="正在整理面试题库与刷题进度…" />
        </div>
      ) : error ? (
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>题库读取失败：</strong>
              {error}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setTick((v) => v + 1)}>
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : questions.length === 0 ? (
        <div className="panel">
          <EmptyState icon={<FileJson size={22} />} title="题库还是空的" description="在本地运行 npm run db:seed 导入内置 40 题，或点击右上角“批量导入”导入自己的 JSON 题库。">
            <button type="button" className="btn btn-primary btn-sm" onClick={openImport}>
              <Upload size={14} /> 批量导入
            </button>
          </EmptyState>
        </div>
      ) : (
        <>
          <section className="drill-summary panel animate-enter">
            <div className="drill-summary-main">
              <div className="drill-progress-copy">
                <span>刷题进度</span>
                <strong>
                  {stats.known}
                  <small> / {questions.length} 已掌握</small>
                </strong>
              </div>
              <div className="drill-progress-track">
                <span style={{ width: `${questions.length ? Math.round((stats.known / questions.length) * 100) : 0}%` }} />
              </div>
            </div>
            <div className="drill-summary-stats">
              <span><i className="mastery-dot known" />会 {stats.known}</span>
              <span><i className="mastery-dot fuzzy" />模糊 {stats.fuzzy}</span>
              <span><i className="mastery-dot unknown" />不会 {stats.unknown}</span>
              <Link href="/interview/mistakes" className="drill-mistakes-link"><BookmarkX size={13} /> 错题本 {stats.mistakes}</Link>
            </div>
          </section>

          <div className="category-row animate-enter" role="tablist" aria-label="面试题分类">
            {["全部", ...INTERVIEW_CATEGORIES].map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={category === cat}
                className={`category-tab ${category === cat ? "active" : ""}`}
                onClick={() => chooseCategory(cat)}
              >
                <span>{cat}</span>
                <small>{categoryCounts[cat] || 0}</small>
              </button>
            ))}
          </div>

          <div className="interview-layout animate-enter-delay">
            <aside className="panel question-bank-panel" aria-label="面试题目列表">
              <div className="bank-search-wrap">
                <Search size={15} aria-hidden="true" />
                <input
                  className="input bank-search"
                  aria-label="搜索题目、关键词或标签"
                  value={search}
                  onChange={(event) => filterBySearch(event.target.value)}
                  placeholder="搜索题目 / 关键词…"
                />
              </div>
              <div className="bank-list-head">
                <span>{category === "全部" ? "全部题目" : category}</span>
                <span>{filtered.length} 题</span>
              </div>
              <div className="bank-question-list">
                {filtered.length === 0 ? (
                  <p className="bank-empty-hint">这个筛选下没有题目，试试其他分类或关键词。</p>
                ) : (
                  filtered.map((q) => {
                    const p = progress[q.id];
                    return (
                      <button
                        type="button"
                        key={q.id}
                        className={`bank-question ${q.id === selectedId ? "active" : ""}`}
                        onClick={() => selectQuestion(q.id)}
                        aria-current={q.id === selectedId ? "true" : undefined}
                      >
                        <span className="bank-question-top">
                          <span className="bank-q-category">{q.category}</span>
                          <span className="bank-q-diff">{DIFFICULTY_LABELS[q.difficulty] || `难度 ${q.difficulty}`}</span>
                          {p?.in_mistakes ? <BookmarkX size={13} className="bank-q-mistake" /> : null}
                        </span>
                        <span className="bank-q-text">{q.question}</span>
                        {p?.familiarity ? <span className={`bank-q-state ${p.familiarity}`}>{FAMILIARITY[p.familiarity].label}</span> : null}
                        <ChevronRight size={14} className="bank-q-chevron" />
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            <section className="question-detail panel" aria-live="polite">
              {selected ? (
                <>
                  <div className="detail-top">
                    <div className="detail-tags">
                      <Tag tone="clay">{selected.category}</Tag>
                      <Tag tone="muted">{DIFFICULTY_LABELS[selected.difficulty] || "基础"}</Tag>
                      {selected.owner_id ? <Tag tone="amber">我的导入</Tag> : null}
                    </div>
                    <span className="detail-id">#{selected.id}</span>
                  </div>
                  <h2 className="detail-question">{selected.question}</h2>
                  <div className="detail-difficulty" aria-label={`难度 ${selected.difficulty} / 5`}>
                    <span>难度</span>
                    <div>{Array.from({ length: 5 }, (_, i) => <i key={i} className={i < selected.difficulty ? "on" : ""} />)}</div>
                    <small>{DIFFICULTY_LABELS[selected.difficulty] || "基础"}</small>
                  </div>

                  <div className="detail-toolbar">
                    <div className="familiarity-picker" role="group" aria-label="标记掌握程度">
                      <span>这题我觉得</span>
                      {(Object.keys(FAMILIARITY) as Familiarity[]).map((key) => {
                        const active = selectedProgress?.familiarity === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            className={`mark-chip ${key} ${active ? "active" : ""}`}
                            aria-pressed={active}
                            disabled={savingMark !== null}
                            onClick={() => saveProgress(selected.id, { familiarity: key })}
                          >
                            {FAMILIARITY[key].label}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      className={`btn btn-sm ${selectedProgress?.in_mistakes ? "btn-danger" : "btn-secondary"}`}
                      aria-pressed={Boolean(selectedProgress?.in_mistakes)}
                      disabled={savingMark !== null}
                      onClick={() => saveProgress(selected.id, { in_mistakes: !selectedProgress?.in_mistakes })}
                    >
                      <BookmarkX size={14} /> {selectedProgress?.in_mistakes ? "已加入错题本 · 点击移除" : "加入错题本"}
                    </button>
                  </div>

                  <div className="detail-answer-toggle">
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      onClick={() => setRevealed((v) => !v)}
                      aria-expanded={revealed}
                    >
                      {revealed ? <EyeOff size={17} /> : <Eye size={17} />} {revealed ? "收起参考答案" : "先自己回答，再看参考答案"}
                    </button>
                    <p>建议先在心里组织 30 秒，再对照。参考答案用于梳理思路，不是唯一标准。</p>
                  </div>

                  {revealed ? (
                    <div className="detail-answer animate-enter">
                      <div className="detail-answer-head">
                        <p className="section-eyebrow">REFERENCE ANSWER</p>
                        <h3>参考答案</h3>
                      </div>
                      {selected.reference_answer ? (
                        <Markdown>{selected.reference_answer}</Markdown>
                      ) : (
                        <p className="hint">这道题还没有参考答案。</p>
                      )}
                      <div className="detail-keywords">
                        <span>关键词</span>
                        <div>{(selected.keywords || []).map((k) => <Tag key={k} tone="amber">{k}</Tag>)}</div>
                      </div>
                      <div className="detail-tags-bottom">
                        {(selected.tags || []).map((t) => <span key={t} className="tag">#{t}</span>)}
                      </div>
                    </div>
                  ) : (
                    <div className="detail-hidden-hint">
                      <HelpCircle size={17} />
                      <span>参考答案与关键词已收起。先试着开口，再点开对照。</span>
                    </div>
                  )}
                </>
              ) : (
                <EmptyState icon={<HelpCircle size={22} />} title="选择一道题" description="从左侧题库中选择你想练的题。" />
              )}
            </section>
          </div>
        </>
      )}

      <Modal
        open={importOpen}
        onClose={closeImport}
        title="批量导入面试题库"
        description="JSON 格式，先解析预览再确认入库。你导入的题目仅自己可见，不会影响内置题库。"
        wide
        footer={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={closeImport} disabled={importBusy}>
              取消
            </button>
            {importPreview ? (
              <>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setImportPreview(null)} disabled={importBusy}>
                  返回修改
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={confirmImport} disabled={importBusy || importPreview.valid.length === 0}>
                  {importBusy ? <Spinner /> : <Check size={14} />} {importBusy ? "正在导入…" : `确认导入 ${importPreview.valid.length} 题`}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={buildPreview}>
                解析并预览
              </button>
            )}
          </>
        }
      >
        {!importPreview ? (
          <>
            <div className="import-format-tip">
              <p><b>支持两种顶层结构：</b>数组 <code>{'[ {...}, {...} ]'}</code>，或 <code>{'{"items":[ ... ]}'}</code>（与内置题库格式一致）。</p>
              <p><b>每道题：</b><code>category</code>、<code>question</code>、<code>reference_answer</code> 必填；<code>keywords</code>、<code>tags</code> 为字符串数组；<code>difficulty</code> 为 1–5。</p>
              <p><b>分类只能是：</b>{INTERVIEW_CATEGORIES.join("、")}。一次最多 200 题；重复题会在预览中自动跳过。</p>
            </div>
            <div className="import-file-row">
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                className="visually-hidden"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setImportError("");
                  if (file.size > 2 * 1024 * 1024) {
                    setImportError("文件超过 2 MB，请拆分成较小的 JSON 再导入。");
                    return;
                  }
                  setImportText(await file.text());
                  setImportPreview(null);
                  event.target.value = "";
                }}
              />
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
                <FileJson size={14} /> 选择 JSON 文件
              </button>
              <span>或直接粘贴到下面</span>
            </div>
            <textarea
              className="textarea import-textarea"
              aria-label="待导入的面试题库 JSON"
              value={importText}
              onChange={(event) => {
                setImportText(event.target.value);
                setImportPreview(null);
                setImportError("");
              }}
              placeholder={'{\n  "items": [\n    {\n      "category": "专业题",\n      "question": "……",\n      "reference_answer": "……",\n      "keywords": ["……"],\n      "difficulty": 3,\n      "tags": ["……"]\n    }\n  ]\n}'}
              spellCheck={false}
            />
            {importError ? <div className="notice notice-error" style={{ marginTop: 10 }} role="alert">{importError}</div> : null}
          </>
        ) : (
          <>
            <div className="import-preview-summary">
              <div><span>读取</span><strong>{importPreview.total}</strong></div>
              <div><span>可导入</span><strong>{importPreview.valid.length}</strong></div>
              <div><span>跳过</span><strong>{importPreview.issues.filter((i) => i.kind === "skip").length}</strong></div>
              <div><span>需修正</span><strong>{importPreview.issues.filter((i) => i.kind === "error").length}</strong></div>
            </div>
            {importPreview.valid.length === 0 ? (
              <div className="notice notice-error">没有可导入的新题。请返回修改后重新解析。</div>
            ) : null}
            {importPreview.valid.length ? (
              <div className="import-preview-block">
                <p className="import-preview-title">将导入的新题（预览前 {Math.min(importPreview.valid.length, 20)} 题）</p>
                <div className="import-preview-list">
                  {importPreview.valid.slice(0, 20).map((item) => (
                    <div className="import-preview-item" key={item.index}>
                      <span className="import-status ok">可导入</span>
                      <div>
                        <strong>{item.question}</strong>
                        <small>{item.category} · 难度 {item.difficulty} · {(item.keywords || []).slice(0, 3).join(" / ") || "无关键词"}</small>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {importPreview.issues.length ? (
              <div className="import-preview-block">
                <p className="import-preview-title">已跳过 / 需修正（{importPreview.issues.length} 项）</p>
                <div className="import-preview-list">
                  {importPreview.issues.slice(0, 40).map((issue) => (
                    <div className="import-preview-item" key={`${issue.index}-${issue.kind}`}>
                      <span className={`import-status ${issue.kind === "error" ? "error" : "skip"}`}>第 {issue.index} 题 · {issue.kind === "error" ? "需修正" : "跳过"}</span>
                      <div>
                        <strong>{issue.question}</strong>
                        <small>{issue.message}</small>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {importError ? <div className="notice notice-error" style={{ marginTop: 10 }} role="alert">{importError}</div> : null}
          </>
        )}
      </Modal>
    </>
  );
}
