"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Layers,
  NotebookPen,
  PanelLeft,
  Pencil,
  Search,
  Upload,
  X,
} from "lucide-react";
import Markdown from "@/components/Markdown";
import Modal from "@/components/Modal";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { formatZhDateTime, shanghaiDate } from "@/lib/study";
import type { TextbookCard, TextbookChapter, TextbookPart, TextbookSection } from "@/lib/types";

const LAST_SECTION_KEY = "study:textbook:last-section";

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

export default function TextbookPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [parts, setParts] = useState<TextbookPart[]>([]);
  const [chapters, setChapters] = useState<TextbookChapter[]>([]);
  const [sections, setSections] = useState<TextbookSection[]>([]);
  const [flashcardIds, setFlashcardIds] = useState<Set<string>>(new Set());
  const [treeError, setTreeError] = useState("");
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeTick, setTreeTick] = useState(0);

  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [treePartId, setTreePartId] = useState<string | null>(null);
  const [expandedChapterId, setExpandedChapterId] = useState<string | null>(null);
  const [treeOpen, setTreeOpen] = useState(false);

  const [cards, setCards] = useState<TextbookCard[]>([]);
  const [cardsLoading, setCardsLoading] = useState(false);
  const [cardsError, setCardsError] = useState("");
  const [cardsTick, setCardsTick] = useState(0);
  const [highlightedCardId, setHighlightedCardId] = useState<string | null>(null);
  const [addingCardId, setAddingCardId] = useState<string | null>(null);

  const [searchQ, setSearchQ] = useState("");
  const [pdfBusy, setPdfBusy] = useState(false);

  const [noteOpen, setNoteOpen] = useState(false);
  const [noteView, setNoteView] = useState<"edit" | "preview">("edit");
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSaved, setNoteSaved] = useState("");
  const [noteUpdatedAt, setNoteUpdatedAt] = useState<string | null>(null);
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [noteTick, setNoteTick] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedSection = useMemo(
    () => sections.find((s) => s.id === selectedSectionId) || null,
    [sections, selectedSectionId],
  );
  const selectedChapter = useMemo(
    () => (selectedSection ? chapters.find((c) => c.id === selectedSection.chapter_id) || null : null),
    [chapters, selectedSection],
  );
  const selectedPart = useMemo(
    () => (selectedChapter ? parts.find((p) => p.id === selectedChapter.part_id) || null : null),
    [parts, selectedChapter],
  );
  const chapterSections = useMemo(
    () => (selectedChapter ? sections.filter((s) => s.chapter_id === selectedChapter.id) : []),
    [sections, selectedChapter],
  );
  const treeChapters = useMemo(
    () => chapters.filter((c) => c.part_id === treePartId),
    [chapters, treePartId],
  );
  const dirtyNote = noteDraft !== noteSaved;

  const fetchTree = useCallback(async () => {
    setTreeLoading(true);
    setTreeError("");
    try {
      const [partsRes, chaptersRes, sectionsRes, flashRes] = await Promise.all([
        supabase.from("textbook_parts").select("id,title,sort_order").order("sort_order"),
        supabase
          .from("textbook_chapters")
          .select("id,part_id,title,sort_order,pdf_page_start,pdf_page_end,intro_md")
          .order("sort_order"),
        supabase
          .from("textbook_sections")
          .select("id,chapter_id,title,sort_order,pdf_page_start,pdf_page_end,intro_md,is_virtual")
          .order("sort_order"),
        supabase.from("flashcards").select("card_id"),
      ]);
      const err = partsRes.error || chaptersRes.error || sectionsRes.error || flashRes.error;
      if (err) throw err;
      const p = (partsRes.data || []) as TextbookPart[];
      const c = (chaptersRes.data || []) as TextbookChapter[];
      const s = (sectionsRes.data || []) as TextbookSection[];
      if (!p.length || !c.length || !s.length) {
        setParts([]);
        setChapters([]);
        setSections([]);
        setTreeError("教材内容尚未导入。请先在本地运行 npm run db:import-textbook。");
        return;
      }
      setParts(p);
      setChapters(c);
      setSections(s);
      setFlashcardIds(new Set((flashRes.data || []).map((row: { card_id: string }) => row.card_id)));

      const query = new URLSearchParams(window.location.search);
      const querySection = query.get("section");
      const queryCard = query.get("card");
      const stored = window.localStorage.getItem(LAST_SECTION_KEY);
      const initial = s.find((item) => item.id === querySection) || s.find((item) => item.id === stored) || s[0];
      const initialChapter = c.find((item) => item.id === initial.chapter_id);
      setSelectedSectionId(initial.id);
      setExpandedChapterId(initial.chapter_id);
      setTreePartId(initialChapter?.part_id || p[0].id);
      if (queryCard) setHighlightedCardId(queryCard);
      if (query.get("note") === "1") {
        setNoteOpen(true);
        setNoteView("preview");
      }
      window.localStorage.setItem(LAST_SECTION_KEY, initial.id);
    } catch (error) {
      setTreeError(messageOf(error));
    } finally {
      setTreeLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    fetchTree();
  }, [fetchTree, treeTick]);

  useEffect(() => {
    if (!selectedSectionId) return;
    let alive = true;
    setCardsLoading(true);
    setCardsError("");
    (async () => {
      try {
        const { data, error } = await supabase
          .from("textbook_cards")
          .select("*")
          .eq("section_id", selectedSectionId)
          .order("sort_order", { ascending: true });
        if (!alive) return;
        if (error) {
          setCardsError(messageOf(error));
          setCards([]);
        } else {
          setCards((data || []) as TextbookCard[]);
        }
      } catch (err) {
        if (!alive) return;
        setCardsError(messageOf(err));
        setCards([]);
      } finally {
        if (alive) setCardsLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [selectedSectionId, supabase, cardsTick]);

  useEffect(() => {
    if (!selectedChapter) return;
    let alive = true;
    setNoteLoading(true);
    setNoteError("");
    (async () => {
      try {
        const { data, error } = await supabase
          .from("chapter_notes")
          .select("content_md,updated_at")
          .eq("chapter_id", selectedChapter.id)
          .maybeSingle();
        if (!alive) return;
        if (error) {
          setNoteError(messageOf(error));
        } else {
          const content: string = data?.content_md || "";
          setNoteSaved(content);
          setNoteDraft(content);
          setNoteUpdatedAt(data?.updated_at || null);
        }
      } catch (err) {
        if (alive) setNoteError(messageOf(err));
      } finally {
        if (alive) setNoteLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [selectedChapter, supabase, noteTick]);

  useEffect(() => {
    if (!highlightedCardId || cardsLoading) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(highlightedCardId);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [highlightedCardId, cardsLoading, cards]);

  function confirmDiscardNote(): boolean {
    if (!dirtyNote) return true;
    return window.confirm("本章笔记还有未保存的修改，切换后将放弃这些修改。确定继续吗？");
  }

  function selectSection(sectionId: string, options: { cardId?: string | null; fromPart?: boolean } = {}) {
    if (sectionId !== selectedSectionId && !confirmDiscardNote()) return;
    const target = sections.find((s) => s.id === sectionId);
    if (!target) return;
    const chapter = chapters.find((c) => c.id === target.chapter_id);
    setSelectedSectionId(sectionId);
    setExpandedChapterId(target.chapter_id);
    setTreePartId(chapter?.part_id || null);
    setHighlightedCardId(options.cardId || null);
    setTreeOpen(false);
    setNoteOpen(false);
    window.localStorage.setItem(LAST_SECTION_KEY, sectionId);
    const url = `/textbook?section=${encodeURIComponent(sectionId)}${options.cardId ? `&card=${encodeURIComponent(options.cardId)}` : ""}`;
    window.history.replaceState(null, "", url);
  }

  function selectPart(partId: string) {
    const firstChapter = chapters.find((c) => c.part_id === partId);
    if (!firstChapter) return;
    const firstSection = sections.find((s) => s.chapter_id === firstChapter.id);
    if (!firstSection) return;
    selectSection(firstSection.id, { fromPart: true });
  }

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = searchQ.trim();
    if (!q) {
      notifyToast("输入关键词后再搜索。", "info");
      return;
    }
    router.push(`/search?q=${encodeURIComponent(q)}`);
  }

  async function addFlashcard(card: TextbookCard) {
    if (flashcardIds.has(card.id) || addingCardId) return;
    setAddingCardId(card.id);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const { error } = await supabase.from("flashcards").insert({ user_id: user.id, card_id: card.id });
      if (error && error.code !== "23505") throw error;
      setFlashcardIds((prev) => new Set(prev).add(card.id));
      notifyToast("已加入今日闪卡队列", "success");
    } catch (error) {
      notifyToast(`加入闪卡失败：${messageOf(error)}`, "error");
    } finally {
      setAddingCardId(null);
    }
  }

  async function openPdf() {
    if (!selectedChapter || pdfBusy) return;
    setPdfBusy(true);
    const popup = window.open("about:blank", "_blank");
    try {
      const response = await fetch(`/api/textbook/pdf?chapter=${encodeURIComponent(selectedChapter.id)}`);
      const data = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!response.ok || !data.url) throw new Error(data.error || "PDF 参考暂时无法打开。");
      if (popup) {
        popup.opener = null;
        popup.location.href = data.url;
      } else {
        window.open(data.url, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      popup?.close();
      notifyToast(messageOf(error), "error");
    } finally {
      setPdfBusy(false);
    }
  }

  async function saveNote(): Promise<boolean> {
    if (!selectedChapter) return false;
    setNoteSaving(true);
    setNoteError("");
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const { data, error } = await supabase
        .from("chapter_notes")
        .upsert(
          { user_id: user.id, chapter_id: selectedChapter.id, content_md: noteDraft },
          { onConflict: "user_id,chapter_id" },
        )
        .select("updated_at")
        .single();
      if (error) throw error;
      setNoteSaved(noteDraft);
      setNoteUpdatedAt(data?.updated_at || new Date().toISOString());
      notifyToast("本章笔记已保存", "success");
      return true;
    } catch (error) {
      setNoteError(`保存失败：${messageOf(error)}`);
      return false;
    } finally {
      setNoteSaving(false);
    }
  }

  function exportNote() {
    if (!selectedChapter) return;
    if (!noteDraft.trim()) {
      notifyToast("当前笔记为空，没有可导出的内容。", "info");
      return;
    }
    const blob = new Blob([noteDraft], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selectedChapter.title.replace(/[\\/:*?"<>|]/g, "_")}_笔记.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notifyToast("已导出当前笔记为 .md", "success");
  }

  async function importNoteFile(file: File) {
    if (!selectedChapter) return;
    setNoteError("");
    if (file.size > 400 * 1024) {
      setNoteError("导入的笔记文件超过 400 KB，请确认选择的是纯 Markdown 文件。");
      return;
    }
    try {
      const content = await file.text();
      if (!content.trim()) {
        setNoteError("这个文件没有可导入的文字。");
        return;
      }
      const confirmed = window.confirm(`将用《${file.name}》的内容覆盖当前章节的已保存笔记，确定继续吗？`);
      if (!confirmed) return;
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const { data, error } = await supabase
        .from("chapter_notes")
        .upsert(
          { user_id: user.id, chapter_id: selectedChapter.id, content_md: content },
          { onConflict: "user_id,chapter_id" },
        )
        .select("updated_at")
        .single();
      if (error) throw error;
      setNoteDraft(content);
      setNoteSaved(content);
      setNoteUpdatedAt(data?.updated_at || new Date().toISOString());
      setNoteView("edit");
      notifyToast("已导入并覆盖当前章节笔记", "success");
    } catch (error) {
      setNoteError(`导入失败：${messageOf(error)}`);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  const cardsByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of cards) {
      if (c.group_key) counts.set(c.group_key, (counts.get(c.group_key) || 0) + 1);
    }
    return counts;
  }, [cards]);

  const pageTitle = selectedSection ? selectedSection.title.replace(/^第[一二三四五六七八九十百零〇\d]+节\s*/, "") : "教材精读";
  const sectionPosition = selectedSection && selectedChapter ? chapterSections.findIndex((s) => s.id === selectedSection.id) + 1 : 0;

  return (
    <>
      <PageHeader
        kicker="TEXTBOOK READER · 临床肿瘤学"
        title="把书读薄，把重点留下。"
        description="按“部/篇 → 章 → 节 → 知识点”精读《临床肿瘤学（第五版）》。分组标题只做导航，正文、表格与公式尽量保留原书秩序；遇到图表请回看 PDF。"
        actions={
          <form className="textbook-search" onSubmit={onSearch} role="search">
            <Search size={15} aria-hidden="true" />
            <input
              aria-label="搜索教材知识点与章节笔记"
              value={searchQ}
              onChange={(event) => setSearchQ(event.target.value)}
              placeholder="搜索知识点或笔记…"
            />
            <button type="submit" className="btn btn-secondary btn-sm">
              搜索
            </button>
          </form>
        }
      />

      {treeLoading ? (
        <div className="panel">
          <LoadingBlock label="正在展开教材目录…" />
        </div>
      ) : treeError ? (
        <div className="panel" style={{ padding: 18 }}>
          <InlineError>
            <div>
              <strong>教材目录读取失败：</strong>
              {treeError}
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setTreeTick((v) => v + 1)}>
                重试
              </button>
            </div>
          </InlineError>
        </div>
      ) : (
        <div className="textbook-layout">
          {treeOpen ? <button type="button" className="tree-scrim" aria-label="关闭教材目录" onClick={() => setTreeOpen(false)} /> : null}
          <aside className={`tree-panel panel ${treeOpen ? "open" : ""}`} aria-label="教材章节树">
            <div className="tree-head">
              <div>
                <p className="section-eyebrow">CONTENTS</p>
                <h2 className="tree-title">教材目录</h2>
              </div>
              <button type="button" className="icon-btn tree-close" aria-label="关闭目录" onClick={() => setTreeOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="part-tabs" role="tablist" aria-label="教材分篇">
              {parts.map((part) => (
                <button
                  key={part.id}
                  type="button"
                  role="tab"
                  aria-selected={treePartId === part.id}
                  className={`part-tab ${treePartId === part.id ? "active" : ""}`}
                  onClick={() => selectPart(part.id)}
                >
                  <span>{part.title}</span>
                  <small>{chapters.filter((c) => c.part_id === part.id).length} 章</small>
                </button>
              ))}
            </div>
            <div className="tree-chapters">
              {treeChapters.map((chapter) => {
                const { number, name } = splitChapterTitle(chapter.title);
                const chSections = sections.filter((s) => s.chapter_id === chapter.id);
                const expanded = expandedChapterId === chapter.id;
                const current = selectedChapter?.id === chapter.id;
                return (
                  <div className={`tree-chapter ${current ? "current" : ""}`} key={chapter.id}>
                    <button
                      type="button"
                      className="tree-chapter-button"
                      aria-expanded={expanded}
                      onClick={() => setExpandedChapterId(expanded ? null : chapter.id)}
                    >
                      <span className="tree-chapter-num">{number ? number.replace(/^第|章$/g, "") : "·"}</span>
                      <span className="tree-chapter-name">{name}</span>
                      {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                    {expanded ? (
                      <div className="tree-sections">
                        {chSections.map((s) => (
                          <button
                            type="button"
                            key={s.id}
                            className={`tree-section ${s.id === selectedSectionId ? "active" : ""}`}
                            aria-current={s.id === selectedSectionId ? "true" : undefined}
                            onClick={() => selectSection(s.id)}
                          >
                            <span>{s.is_virtual ? "全章" : s.title.split(/\s+/)[0]}</span>
                            <span className="tree-section-name">{s.is_virtual ? "全章内容" : s.title.replace(/^第[一二三四五六七八九十百零〇\d]+节\s*/, "")}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <p className="tree-hint">章节树来自 PDF 书签；第一章无节级书签，以“全章内容”承托。</p>
          </aside>

          <section className="reader-panel" aria-live="polite">
            <div className="reader-bar">
              <button type="button" className="btn btn-secondary btn-sm reader-tree-button" onClick={() => setTreeOpen(true)}>
                <PanelLeft size={15} /> 章节目录
              </button>
              <div className="reader-breadcrumb" aria-label="当前位置">
                <span>{selectedPart?.title || "教材"}</span>
                <ChevronRight size={12} />
                <span>{selectedChapter?.title || "—"}</span>
                <ChevronRight size={12} />
                <strong>{selectedSection?.is_virtual ? "全章内容" : selectedSection?.title || "—"}</strong>
              </div>
              <div className="reader-tools">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setNoteError("");
                    setNoteOpen(true);
                  }}
                >
                  <NotebookPen size={14} /> 章节笔记{dirtyNote ? " · 未保存" : ""}
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={openPdf} disabled={pdfBusy || !selectedChapter}>
                  {pdfBusy ? <Spinner /> : <ExternalLink size={14} />} PDF 参考
                </button>
              </div>
            </div>

            {selectedChapter && selectedSection ? (
              <>
                <header className="reader-title-block">
                  <div className="reader-title-meta">
                    <span className="tag tag-clay">{selectedPart?.title || "教材"}</span>
                    <span>{selectedChapter.title}</span>
                    {selectedSection && chapterSections.length > 1 ? (
                      <span>
                        · 第 {sectionPosition} / {chapterSections.length} 节
                      </span>
                    ) : null}
                  </div>
                  <h1>{selectedSection.is_virtual ? selectedChapter.title.split(/\s+/).slice(1).join(" ") || selectedSection.title : pageTitle}</h1>
                  <p className="reader-title-sub">
                    {selectedSection.is_virtual ? "第一章 · 全章内容" : selectedSection.title}
                    <span> · 原书 p.{selectedChapter.pdf_page_start}–{selectedChapter.pdf_page_end}</span>
                  </p>
                </header>

                {selectedSection.sort_order === 1 && selectedChapter.intro_md ? (
                  <div className="reader-intro panel-inset">
                    <Markdown>{selectedChapter.intro_md}</Markdown>
                  </div>
                ) : null}

                {cardsLoading ? (
                  <div className="panel-tree-loading">
                    <LoadingBlock label="正在翻开这一节的知识卡片…" />
                  </div>
                ) : cardsError ? (
                  <InlineError>
                    <div>
                      读取知识点失败：{cardsError}
                      <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 10 }} onClick={() => setCardsTick((v) => v + 1)}>
                        重试
                      </button>
                    </div>
                  </InlineError>
                ) : (
                  <>
                    {selectedSection.intro_md ? (
                      <div className="reader-intro panel-inset">
                        <Markdown>{selectedSection.intro_md}</Markdown>
                      </div>
                    ) : null}

                    {cards.length === 0 ? (
                      <div className="panel">
                        <EmptyState
                          icon={<FileText size={22} />}
                          title="这一节暂时没有识别到正文"
                          description={`原书内容可能以图表或图片为主。可以点击“PDF 参考”，对照原书第 ${selectedChapter.pdf_page_start} 页继续阅读。`}
                        >
                          <button type="button" className="btn btn-primary btn-sm" onClick={openPdf}>
                            <ExternalLink size={14} /> 打开 PDF 参考
                          </button>
                        </EmptyState>
                      </div>
                    ) : (
                      <div className="knowledge-flow">
                        {(() => {
                          const seenGroups = new Set<string>();
                          return cards.map((card, idx) => {
                            const showGroup = Boolean(card.group_key && !seenGroups.has(card.group_key));
                            if (card.group_key) seenGroups.add(card.group_key);
                            const added = flashcardIds.has(card.id);
                            const groupCount = card.group_key ? cardsByGroup.get(card.group_key) || 0 : 0;
                            return (
                              <div key={card.id} className={showGroup ? "knowledge-group" : "knowledge-group-continued"}>
                                {showGroup ? (
                                  <div className="knowledge-group-head">
                                    {card.group_eyebrow ? <p className="group-eyebrow">{card.group_eyebrow}</p> : null}
                                    <div className="group-title-row">
                                      <h2>{card.group_title}</h2>
                                      <span>{groupCount} 个知识点</span>
                                    </div>
                                    {card.group_intro_md ? (
                                      <div className="group-intro">
                                        <Markdown>{card.group_intro_md}</Markdown>
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}
                                <article id={card.id} className={`knowledge-card panel ${highlightedCardId === card.id ? "is-highlighted" : ""}`}>
                                  <div className="knowledge-card-head">
                                    <span className="card-index">{String(idx + 1).padStart(2, "0")}</span>
                                    <div className="card-heading">
                                      <p className="card-group-label">所属分组 · {card.group_title || selectedSection.title}</p>
                                      <h3>{card.title}</h3>
                                    </div>
                                  </div>
                                  {card.content_md ? (
                                    <Markdown className="knowledge-body">{card.content_md}</Markdown>
                                  ) : (
                                    <div className="card-empty-note">
                                      <FileText size={17} />
                                      <span>原书此处以图表或图片为主，正文未识别。请通过右上角“PDF 参考”查看第 {card.page_start || selectedChapter.pdf_page_start} 页。</span>
                                    </div>
                                  )}
                                  <footer className="knowledge-card-foot">
                                    <span className="card-source">
                                      原书 p.{card.page_start || selectedChapter.pdf_page_start}
                                      {card.page_end && card.page_end !== card.page_start ? `–${card.page_end}` : ""}
                                    </span>
                                    <div className="card-actions">
                                      {added ? (
                                        <span className="card-added">
                                          <Check size={14} strokeWidth={2.2} /> 已加入
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          className="btn btn-soft btn-sm"
                                          onClick={() => addFlashcard(card)}
                                          disabled={addingCardId === card.id}
                                        >
                                          {addingCardId === card.id ? <Spinner className="spinner-dark" /> : <Layers size={14} />}
                                          {addingCardId === card.id ? "加入中…" : "加入闪卡"}
                                        </button>
                                      )}
                                    </div>
                                  </footer>
                                </article>
                              </div>
                            );
                          });
                        })()}
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              <div className="panel">
                <EmptyState icon={<BookOpen size={22} />} title="选择一节开始阅读" description="从左侧目录里展开一章，选择你此刻想读的那一节。">
                  <button type="button" className="btn btn-primary btn-sm reader-tree-button" onClick={() => setTreeOpen(true)}>
                    <PanelLeft size={14} /> 打开章节目录
                  </button>
                </EmptyState>
              </div>
            )}

            <p className="reader-disclaimer">
              医学内容仅作学习展示，不自动改写教材原文。教材与拆分 PDF 仅本人登录后可见；具体诊疗请以现行指南、原书与导师意见为准。
            </p>
          </section>
        </div>
      )}

      <Modal
        open={noteOpen}
        onClose={() => setNoteOpen(false)}
        title="章节笔记"
        description={selectedChapter ? `${selectedChapter.title} · 一章一条 Markdown 笔记，保存后可导出或导入覆盖` : "请选择章节"}
        wide
        footer={
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNoteOpen(false)}>
              收起
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={exportNote} disabled={!selectedChapter}>
              <Download size={14} /> 导出 .md
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInputRef.current?.click()} disabled={!selectedChapter || noteSaving}>
              <Upload size={14} /> 导入覆盖
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => saveNote()} disabled={noteSaving || noteLoading || !selectedChapter}>
              {noteSaving ? <Spinner /> : <Check size={14} />} {noteSaving ? "保存中…" : "保存笔记"}
            </button>
          </>
        }
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,text/markdown,text/plain"
          className="visually-hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) importNoteFile(file);
          }}
        />
        <div className="note-toolbar">
          <div className="note-tabs" role="tablist" aria-label="笔记编辑与预览">
            <button type="button" role="tab" aria-selected={noteView === "edit"} className={`chip ${noteView === "edit" ? "active" : ""}`} onClick={() => setNoteView("edit")}>
              <Pencil size={13} /> 编辑 Markdown
            </button>
            <button type="button" role="tab" aria-selected={noteView === "preview"} className={`chip ${noteView === "preview" ? "active" : ""}`} onClick={() => setNoteView("preview")}>
              预览
            </button>
          </div>
          <span className="note-status">
            {noteLoading ? "正在读取笔记…" : dirtyNote ? "有未保存修改" : noteUpdatedAt ? `上次保存 ${formatZhDateTime(noteUpdatedAt)}` : "尚未保存过笔记"}
          </span>
        </div>
        {noteError ? <div className="notice notice-error" style={{ marginBottom: 11 }}>{noteError}</div> : null}
        {noteView === "edit" ? (
          <textarea
            className="textarea note-textarea"
            aria-label="章节 Markdown 笔记"
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            placeholder={"把这一章的线索、易混点和自己的理解写在这里。\n\n支持 Markdown：标题、列表、表格、引用、公式…\n例如：\n## 我的理解\n- 重点一：…\n- 还没想清：…"}
            spellCheck={false}
          />
        ) : (
          <div className="note-preview panel-inset">
            {noteDraft.trim() ? <Markdown>{noteDraft}</Markdown> : <p className="note-empty-preview">还没有内容。切回“编辑 Markdown”，写下本章的第一条线索。</p>}
          </div>
        )}
        <p className="hint">导入 .md 会直接覆盖当前章节已保存的笔记；导出会保存当前编辑中的内容。每章只有一条笔记。</p>
      </Modal>
    </>
  );
}
