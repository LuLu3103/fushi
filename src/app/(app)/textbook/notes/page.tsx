"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Check,
  Download,
  Eye,
  FileText,
  NotebookPen,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import Markdown from "@/components/Markdown";
import Modal from "@/components/Modal";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { formatZhDateTime, truncateText } from "@/lib/study";
import type { TextbookPart } from "@/lib/types";
import styles from "./notes.module.css";

const MAX_IMPORT_BYTES = 400 * 1024;
const EMPTY_NOTE = "";
const FILTERS = [
  { key: "all", label: "全部" },
  { key: "written", label: "已写笔记" },
  { key: "unwritten", label: "未写笔记" },
] as const;

type NoteFilter = (typeof FILTERS)[number]["key"];
type ChapterLite = { id: string; part_id: string; title: string; sort_order: number };
type SectionLite = { id: string; chapter_id: string; sort_order: number };
type NoteRecord = { content_md: string; updated_at: string };
type NoteMap = Record<string, NoteRecord>;
type PendingImport = { fileName: string; content: string };
type ChapterGroup = { part: TextbookPart; chapters: ChapterLite[]; totalCount: number; writtenCount: number };
type EditorMode = "edit" | "preview";

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return "发生了未知错误";
}

function splitChapterTitle(title: string): { number: string; name: string } {
  const match = title.match(/^(第[一二三四五六七八九十百零〇\d]+章)\s*(.*)$/);
  if (match) return { number: match[1], name: match[2] || match[1] };
  return { number: "", name: title };
}

function isWrittenNote(note: NoteRecord | undefined): boolean {
  return Boolean(note && note.content_md.trim().length > 0);
}

function countNoteChars(text: string): number {
  return Array.from(text.replace(/\s+/g, "")).length;
}

function formatCount(value: number): string {
  return String(Math.max(0, Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatUpdatedAt(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    return formatZhDateTime(iso, true);
  } catch {
    return "";
  }
}

function countForFilter(filter: NoteFilter, stats: { total: number; written: number; unwritten: number }): number {
  if (filter === "written") return stats.written;
  if (filter === "unwritten") return stats.unwritten;
  return stats.total;
}

function exportFileName(title: string): string {
  return `${title.replace(/[\\/:*?"<>|]/g, "_")}_笔记.md`;
}

export default function ChapterNotesPage() {
  const supabase = useMemo(() => createClient(), []);

  const [parts, setParts] = useState<TextbookPart[]>([]);
  const [chapters, setChapters] = useState<ChapterLite[]>([]);
  const [sections, setSections] = useState<SectionLite[]>([]);
  const [notes, setNotes] = useState<NoteMap>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [filter, setFilter] = useState<NoteFilter>("all");
  const [query, setQuery] = useState("");

  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState(EMPTY_NOTE);
  const [noteSaved, setNoteSaved] = useState(EMPTY_NOTE);
  const [noteUpdatedAt, setNoteUpdatedAt] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<EditorMode>("edit");
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);

  const savingRef = useRef(false);
  const sessionRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError("");
    (async () => {
      try {
        const [partsRes, chaptersRes, sectionsRes, notesRes] = await Promise.all([
          supabase.from("textbook_parts").select("id,title,sort_order").order("sort_order"),
          supabase.from("textbook_chapters").select("id,part_id,title,sort_order").order("sort_order"),
          supabase.from("textbook_sections").select("id,chapter_id,sort_order").order("sort_order"),
          supabase.from("chapter_notes").select("chapter_id,content_md,updated_at"),
        ]);
        const firstError = partsRes.error || chaptersRes.error || sectionsRes.error || notesRes.error;
        if (firstError) throw firstError;
        if (!alive) return;

        const nextParts = ((partsRes.data || []) as TextbookPart[])
          .slice()
          .sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
        const nextChapters = ((chaptersRes.data || []) as ChapterLite[])
          .slice()
          .sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
        const nextSections = ((sectionsRes.data || []) as SectionLite[])
          .slice()
          .sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
        const nextNotes: NoteMap = {};
        for (const row of (notesRes.data || []) as Array<{
          chapter_id?: string | null;
          content_md?: string | null;
          updated_at?: string | null;
        }>) {
          if (!row?.chapter_id) continue;
          nextNotes[row.chapter_id] = {
            content_md: row.content_md || "",
            updated_at: row.updated_at || "",
          };
        }

        setParts(nextParts);
        setChapters(nextChapters);
        setSections(nextSections);
        setNotes(nextNotes);
      } catch (error) {
        if (alive) setLoadError(messageOf(error));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [supabase, reloadTick]);

  const chapterById = useMemo(() => new Map(chapters.map((chapter) => [chapter.id, chapter])), [chapters]);
  const partById = useMemo(() => new Map(parts.map((part) => [part.id, part])), [parts]);

  const firstSectionByChapter = useMemo(() => {
    const map = new Map<string, SectionLite>();
    for (const section of sections) {
      const current = map.get(section.chapter_id);
      if (!current || Number(section.sort_order) < Number(current.sort_order)) map.set(section.chapter_id, section);
    }
    return map;
  }, [sections]);

  const stats = useMemo(() => {
    let written = 0;
    let chars = 0;
    for (const chapter of chapters) {
      const note = notes[chapter.id];
      if (isWrittenNote(note)) {
        written += 1;
        chars += countNoteChars(note!.content_md);
      }
    }
    return { total: chapters.length, written, unwritten: chapters.length - written, chars };
  }, [chapters, notes]);

  const allGroups = useMemo<ChapterGroup[]>(() => {
    return parts
      .map((part) => {
        const groupChapters = chapters.filter((chapter) => chapter.part_id === part.id);
        return {
          part,
          chapters: groupChapters,
          totalCount: groupChapters.length,
          writtenCount: groupChapters.filter((chapter) => isWrittenNote(notes[chapter.id])).length,
        };
      })
      .filter((group) => group.chapters.length > 0);
  }, [parts, chapters, notes]);

  const normalizedQuery = query.trim().toLowerCase();

  const visibleGroups = useMemo(() => {
    return allGroups
      .map((group) => ({
        ...group,
        chapters: group.chapters.filter((chapter) => {
          const written = isWrittenNote(notes[chapter.id]);
          if (filter === "written" && !written) return false;
          if (filter === "unwritten" && written) return false;
          if (!normalizedQuery) return true;
          return `${chapter.title} ${group.part.title}`.toLowerCase().includes(normalizedQuery);
        }),
      }))
      .filter((group) => group.chapters.length > 0);
  }, [allGroups, filter, normalizedQuery, notes]);

  const visibleCount = useMemo(
    () => visibleGroups.reduce((total, group) => total + group.chapters.length, 0),
    [visibleGroups],
  );

  const activeChapter = useMemo(
    () => (activeChapterId ? chapters.find((chapter) => chapter.id === activeChapterId) || null : null),
    [activeChapterId, chapters],
  );
  const activePart = activeChapter ? partById.get(activeChapter.part_id) || null : null;

  const dirty = noteDraft !== noteSaved;
  const draftChars = countNoteChars(noteDraft);
  const hasActiveContent = Boolean(noteDraft.trim() || noteSaved.trim());
  const hasFilter = filter !== "all" || normalizedQuery.length > 0;
  const progress = stats.total > 0 ? Math.round((stats.written / stats.total) * 100) : 0;

  let saveStatus = "还没有保存过笔记";
  if (noteSaving) saveStatus = "正在保存…";
  else if (dirty) saveStatus = "有未保存的修改";
  else if (noteSaved.trim()) saveStatus = noteUpdatedAt ? `上次保存 ${formatUpdatedAt(noteUpdatedAt) || "刚刚"}` : "已保存";
  else if (noteUpdatedAt) saveStatus = "当前笔记为空";

  let emptyTitle = "没有符合条件的章节";
  if (normalizedQuery) emptyTitle = "没有找到匹配的章节";
  else if (filter === "written") emptyTitle = "还没有写过章节笔记";
  else if (filter === "unwritten") emptyTitle = "所有章节都写上笔记了";

  let emptyDescription = "调整筛选条件后再试试。";
  if (normalizedQuery) {
    emptyDescription = `没有章名或篇名包含“${query.trim()}”的章节。换个关键词，或清除筛选后再试。`;
  } else if (filter === "written") {
    emptyDescription = "从“全部”里挑一章，写下第一条线索。保存之后，已写章节会汇总到这里。";
  } else if (filter === "unwritten") {
    emptyDescription = "所有章节都已留有笔记，可以切到“已写笔记”继续修改。";
  }

  function openNote(chapterId: string) {
    const chapter = chapterById.get(chapterId);
    if (!chapter) return;
    const note = notes[chapterId];
    sessionRef.current += 1;
    setActiveChapterId(chapterId);
    setNoteDraft(note?.content_md ?? "");
    setNoteSaved(note?.content_md ?? "");
    setNoteUpdatedAt(note?.updated_at || null);
    setEditorMode("edit");
    setNoteError("");
    setPendingImport(null);
  }

  const closeNoteModal = useCallback(() => {
    if (noteSaving || savingRef.current) return;
    if (pendingImport) {
      if (!window.confirm("导入的文件还没有确认应用。关闭后将放弃本次导入，确定继续吗？")) return;
    } else if (dirty) {
      if (!window.confirm("本章笔记还有未保存的修改，关闭后将放弃这些修改。确定继续吗？")) return;
    }
    sessionRef.current += 1;
    setActiveChapterId(null);
    setPendingImport(null);
    setEditorMode("edit");
    setNoteError("");
  }, [dirty, noteSaving, pendingImport]);

  async function persistNote(content: string, successMessage: string, errorPrefix: string): Promise<boolean> {
    const chapter = activeChapter;
    if (!chapter || savingRef.current) return false;
    savingRef.current = true;
    setNoteSaving(true);
    setNoteError("");
    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const { data, error } = await supabase
        .from("chapter_notes")
        .upsert(
          { user_id: user.id, chapter_id: chapter.id, content_md: content },
          { onConflict: "user_id,chapter_id" },
        )
        .select("updated_at")
        .single();
      if (error) throw error;
      const updatedAt = (data as { updated_at?: string } | null)?.updated_at || new Date().toISOString();
      setNoteDraft(content);
      setNoteSaved(content);
      setNoteUpdatedAt(updatedAt);
      setNotes((prev) => ({
        ...prev,
        [chapter.id]: { content_md: content, updated_at: updatedAt },
      }));
      notifyToast(successMessage, "success");
      return true;
    } catch (error) {
      const detail = messageOf(error);
      setNoteError(`${errorPrefix}：${detail}`);
      notifyToast(`${errorPrefix}：${detail}`, "error");
      return false;
    } finally {
      savingRef.current = false;
      setNoteSaving(false);
    }
  }

  async function saveNote() {
    if (!activeChapter) return;
    await persistNote(noteDraft, "本章笔记已保存", "保存失败");
  }

  async function clearNote() {
    if (!activeChapter || noteSaving) return;
    if (noteSaved.trim()) {
      if (!window.confirm(`确定清空《${activeChapter.title}》的笔记吗？清空后会立即保存，列表将显示为“未写笔记”。`)) return;
      const ok = await persistNote("", "本章笔记已清空", "清空失败");
      if (ok) setEditorMode("edit");
      return;
    }
    if (!noteDraft.trim()) return;
    if (!window.confirm("当前只有未保存的草稿。确定清空编辑区吗？")) return;
    setNoteDraft("");
    setNoteError("");
  }

  function exportNote() {
    if (!activeChapter) return;
    if (!noteDraft.trim()) {
      notifyToast("当前笔记为空，没有可导出的内容。", "info");
      return;
    }
    const blob = new Blob([noteDraft], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = exportFileName(activeChapter.title);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notifyToast("已导出当前编辑内容为 .md", "success");
  }

  async function handleImportFile(file: File) {
    if (!activeChapter) return;
    const session = sessionRef.current;
    setNoteError("");
    const lowerName = file.name.toLowerCase();
    const isMarkdownName = lowerName.endsWith(".md") || lowerName.endsWith(".markdown");
    if (!isMarkdownName && file.type !== "text/markdown") {
      setNoteError("只支持导入 .md 或 .markdown 文件，请重新选择。");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setNoteError("导入的笔记文件超过 400 KB，请确认选择的是纯 Markdown 文件。");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    try {
      const content = await file.text();
      if (sessionRef.current !== session) return;
      if (!content.trim()) {
        setNoteError("这个文件没有可导入的文字。");
        return;
      }
      setPendingImport({ fileName: file.name || "未命名.md", content });
      setEditorMode("edit");
    } catch (error) {
      if (sessionRef.current === session) setNoteError(`读取文件失败：${messageOf(error)}`);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function cancelImport() {
    setPendingImport(null);
    setNoteError("");
  }

  async function confirmImport() {
    if (!pendingImport) return;
    const ok = await persistNote(pendingImport.content, "已导入并覆盖当前章节笔记", "导入失败");
    if (ok) {
      setPendingImport(null);
      setEditorMode("edit");
    }
  }

  return (
    <>
      <PageHeader
        kicker="CHAPTER NOTES · 章节笔记"
        title="把一章，写成自己的话。"
        description="《临床肿瘤学》的每一章，都可以留下一条 Markdown 笔记。把重点、易混点和自己的理解写在这里，随时回来续写、预览、导出或导入。"
        actions={
          <>
            {!loading && !loadError ? (
              <span className={styles.headerPill}>
                <NotebookPen size={14} aria-hidden="true" /> 已写 <strong>{stats.written}</strong> / {stats.total} 章
              </span>
            ) : null}
            <Link href="/textbook" className="btn btn-secondary btn-sm">
              <BookOpen size={14} aria-hidden="true" /> 教材精读
            </Link>
          </>
        }
      />

      {!loading && !loadError && chapters.length > 0 ? (
        <section className={`panel ${styles.controls}`} aria-label="章节笔记筛选与概览">
          <div className={styles.controlsTop}>
            <div className={styles.search} role="search" aria-label="搜索章节">
              <Search size={15} aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setQuery("");
                }}
                placeholder="搜索章名或篇名…"
                aria-label="搜索章名或篇名"
                autoComplete="off"
                spellCheck={false}
              />
              {query ? (
                <button type="button" className={styles.searchClear} onClick={() => setQuery("")} aria-label="清空搜索">
                  <X size={13} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <div className={styles.filters} role="group" aria-label="按笔记状态筛选">
              {FILTERS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`chip ${filter === item.key ? "active" : ""}`}
                  aria-pressed={filter === item.key}
                  onClick={() => setFilter(item.key)}
                >
                  {item.label}
                  <small>{formatCount(countForFilter(item.key, stats))}</small>
                </button>
              ))}
            </div>
          </div>
          <div className={styles.controlsMeta}>
            <span>
              共 <strong>{stats.total}</strong> 章 · 已写 <strong>{stats.written}</strong> 章
              {hasFilter ? ` · 当前显示 ${visibleCount} 章` : ""}
            </span>
            <span>
              笔记约 <strong>{formatCount(stats.chars)}</strong> 字
            </span>
            <div className={styles.progress} aria-hidden="true">
              <span style={{ width: `${progress}%` }} />
            </div>
            <span className={styles.progressText}>已写 {progress}%</span>
          </div>
        </section>
      ) : null}

      {loading ? (
        <div className="panel">
          <LoadingBlock label="正在翻开章节笔记…" />
        </div>
      ) : loadError ? (
        <div className={`panel ${styles.errorPad}`}>
          <InlineError>
            <div>
              <strong>读取章节笔记失败：</strong>
              {loadError}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginLeft: 10 }}
                onClick={() => setReloadTick((value) => value + 1)}
              >
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : chapters.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<NotebookPen size={22} aria-hidden="true" />}
            title="教材目录还是空的"
            description="还没有读到任何章节。请先在本地运行 npm run db:import-textbook 导入教材，然后再试一次。"
          >
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setReloadTick((value) => value + 1)}>
              重新加载
            </button>
          </EmptyState>
        </div>
      ) : visibleGroups.length === 0 ? (
        <div className="panel">
          <EmptyState icon={<Search size={21} aria-hidden="true" />} title={emptyTitle} description={emptyDescription}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setFilter("all");
                setQuery("");
              }}
            >
              清除筛选，查看全部章节
            </button>
          </EmptyState>
        </div>
      ) : (
        <>
          <div className={styles.groups}>
            {visibleGroups.map((group) => {
              const tone = Math.max(
                0,
                allGroups.findIndex((item) => item.part.id === group.part.id),
              );
              return (
                <section
                  key={group.part.id}
                  className={`panel ${styles.group}`}
                  data-tone={tone % 5}
                  aria-labelledby={`notes-part-${group.part.id}`}
                >
                  <header className={styles.groupHead}>
                    <div className={styles.groupHeading}>
                      <span className={styles.partBadge}>PART {String(tone + 1).padStart(2, "0")}</span>
                      <h2 id={`notes-part-${group.part.id}`} className={styles.groupTitle}>
                        {group.part.title}
                      </h2>
                    </div>
                    <div className={styles.groupCounts}>
                      <span>
                        共 <strong>{group.totalCount}</strong> 章
                      </span>
                      <span>
                        已写 <strong>{group.writtenCount}</strong> 章
                      </span>
                    </div>
                  </header>
                  <div className={styles.chapterList}>
                    {group.chapters.map((chapter) => {
                      const note = notes[chapter.id];
                      const written = isWrittenNote(note);
                      const { number, name } = splitChapterTitle(chapter.title);
                      const numeral = number.replace(/^第|章$/g, "");
                      const chars = written && note ? countNoteChars(note.content_md) : 0;
                      const updatedLabel = written && note ? formatUpdatedAt(note.updated_at) : "";
                      const excerpt = written && note ? truncateText(note.content_md, 90) : "";
                      const firstSection = firstSectionByChapter.get(chapter.id);
                      const readHref = firstSection
                        ? `/textbook?section=${encodeURIComponent(firstSection.id)}`
                        : "/textbook";
                      return (
                        <article className={styles.chapter} key={chapter.id}>
                          <div className={styles.chapterNum} aria-hidden="true">
                            <strong className={numeral.length >= 3 ? styles.numeralLong : undefined}>
                              {numeral || "·"}
                            </strong>
                            <small>{number ? "章" : "章节"}</small>
                          </div>
                          <div className={styles.chapterInfo}>
                            <div className={styles.chapterTitleRow}>
                              <h3 className={styles.chapterTitle}>
                                <span className="visually-hidden">{number ? `${number} ` : ""}</span>
                                {name}
                              </h3>
                              <span
                                className={`tag ${written ? styles.writtenTag : styles.unwrittenTag} ${styles.statusTag}`}
                              >
                                {written ? "已写笔记" : "未写笔记"}
                              </span>
                            </div>
                            <div className={styles.chapterMeta}>
                              <span className={styles.partChip}>{group.part.title}</span>
                              {written ? (
                                <>
                                  <span>约 {formatCount(chars)} 字</span>
                                  {updatedLabel ? <span>更新于 {updatedLabel}</span> : null}
                                </>
                              ) : (
                                <span>尚未开始</span>
                              )}
                            </div>
                            {excerpt ? <p className={styles.excerpt}>{excerpt}</p> : null}
                          </div>
                          <div className={styles.chapterActions}>
                            <Link
                              href={readHref}
                              className="btn btn-secondary btn-sm"
                              aria-label={`去精读：${chapter.title}`}
                              title="在教材精读中定位到本章第一节"
                            >
                              <BookOpen size={14} aria-hidden="true" /> 去精读
                            </Link>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => openNote(chapter.id)}
                              aria-haspopup="dialog"
                            >
                              {written ? (
                                <Pencil size={14} aria-hidden="true" />
                              ) : (
                                <NotebookPen size={14} aria-hidden="true" />
                              )}
                              {written ? "编辑笔记" : "写笔记"}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
          <p className={styles.footnote}>
            笔记保存在你的个人账号下，登录后仅本人可见。每章只有一条笔记；点击“保存笔记”后才会更新列表。
          </p>
        </>
      )}

      <Modal
        open={Boolean(activeChapter)}
        onClose={closeNoteModal}
        title="章节笔记"
        description={
          activeChapter
            ? `${activeChapter.title}${activePart ? ` · ${activePart.title}` : ""} · 每章一条 Markdown 笔记，支持预览、导入与导出`
            : "请选择章节"
        }
        wide
        footer={
          <div className={styles.modalActions}>
            {pendingImport ? (
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={cancelImport} disabled={noteSaving}>
                  返回编辑
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void confirmImport()}
                  disabled={noteSaving}
                >
                  {noteSaving ? <Spinner /> : <Check size={14} aria-hidden="true" />}{" "}
                  {noteSaving ? "正在覆盖…" : "确认覆盖并保存"}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={closeNoteModal} disabled={noteSaving}>
                  收起
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={exportNote} disabled={noteSaving}>
                  <Download size={14} aria-hidden="true" /> 导出 .md
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={noteSaving || !activeChapter}
                >
                  <Upload size={14} aria-hidden="true" /> 导入 .md
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void saveNote()}
                  disabled={noteSaving || !activeChapter}
                >
                  {noteSaving ? <Spinner /> : <Check size={14} aria-hidden="true" />}{" "}
                  {noteSaving ? "保存中…" : "保存笔记"}
                </button>
              </>
            )}
          </div>
        }
      >
        {activeChapter ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,text/markdown,text/plain"
              className="visually-hidden"
              aria-label="选择要导入的 Markdown 文件"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleImportFile(file);
              }}
            />
            {noteError ? (
              <div style={{ marginBottom: 11 }}>
                <InlineError>{noteError}</InlineError>
              </div>
            ) : null}
            {pendingImport ? (
              <>
                <div className={styles.importHead}>
                  <span className={styles.importBadge}>导入预览 · 尚未覆盖</span>
                  <FileText size={14} aria-hidden="true" />
                  <strong className={styles.importName} title={pendingImport.fileName}>
                    {pendingImport.fileName}
                  </strong>
                  <span className={styles.importSize}>约 {formatCount(countNoteChars(pendingImport.content))} 字</span>
                </div>
                <div className={`notice ${styles.importNotice}`}>
                  请先核对下面的预览。点击“确认覆盖并保存”后，才会用这份文件替换本章已保存的笔记和编辑区内容
                  {dirty ? "（包括当前尚未保存的修改）" : ""}；点击“返回编辑”则不会应用。
                </div>
                <div className="note-preview panel-inset">
                  <Markdown>{pendingImport.content}</Markdown>
                </div>
              </>
            ) : (
              <>
                <div className={styles.editorToolbar}>
                  <div className="note-tabs" role="tablist" aria-label="笔记编辑与预览">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={editorMode === "edit"}
                      className={`chip ${editorMode === "edit" ? "active" : ""}`}
                      onClick={() => setEditorMode("edit")}
                    >
                      <Pencil size={13} aria-hidden="true" /> 编辑 Markdown
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={editorMode === "preview"}
                      className={`chip ${editorMode === "preview" ? "active" : ""}`}
                      onClick={() => setEditorMode("preview")}
                    >
                      <Eye size={13} aria-hidden="true" /> 预览
                    </button>
                  </div>
                  <div className={styles.editorMeta}>
                    <span className={styles.editorStatus}>
                      {draftChars > 0 ? `约 ${formatCount(draftChars)} 字 · ` : ""}
                      {saveStatus}
                    </span>
                    {hasActiveContent ? (
                      <button
                        type="button"
                        className={styles.clearButton}
                        onClick={() => void clearNote()}
                        disabled={noteSaving}
                      >
                        <Trash2 size={12} aria-hidden="true" /> {noteSaved.trim() ? "清空笔记" : "清空草稿"}
                      </button>
                    ) : null}
                  </div>
                </div>
                {editorMode === "edit" ? (
                  <textarea
                    className={`textarea note-textarea ${styles.editorTextarea}`}
                    aria-label="章节 Markdown 笔记"
                    value={noteDraft}
                    onChange={(event) => setNoteDraft(event.target.value)}
                    placeholder={
                      "把这一章的线索、易混点和自己的理解写在这里。\n\n支持 Markdown：标题、列表、表格、引用、公式…\n例如：\n## 我的理解\n- 重点一：…\n- 还没想清：…"
                    }
                    spellCheck={false}
                    disabled={noteSaving}
                  />
                ) : (
                  <div className="note-preview panel-inset">
                    {noteDraft.trim() ? (
                      <Markdown>{noteDraft}</Markdown>
                    ) : (
                      <p className="note-empty-preview">还没有内容。切回“编辑 Markdown”，写下本章的第一条线索。</p>
                    )}
                  </div>
                )}
                <p className="hint">
                  每章只有一条笔记，保存后会覆盖该章上次保存的内容。导入 .md 会先显示预览、确认后才会覆盖；导出会保存当前编辑中的内容。
                </p>
              </>
            )}
          </>
        ) : null}
      </Modal>
    </>
  );
}
