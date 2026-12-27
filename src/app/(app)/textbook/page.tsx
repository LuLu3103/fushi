"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Highlighter,
  Info,
  Layers,
  NotebookPen,
  PanelLeft,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import ChapterMindMap, { ReaderViewSwitch, type ReaderView } from "@/components/ChapterMindMap";
import mindmapStyles from "@/components/ChapterMindMap.module.css";
import Markdown from "@/components/Markdown";
import Modal from "@/components/Modal";
import { notifyToast } from "@/components/ToastHost";
import { EmptyState, InlineError, LoadingBlock, PageHeader, Spinner } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { formatZhDateTime, shanghaiDate } from "@/lib/study";
import {
  checkHighlightSelection,
  findHighlightRoot,
  isHighlightsTableMissing,
  normalizeHighlightQuote,
  validateHighlightQuote,
  type TextbookHighlight,
} from "@/lib/textbook-highlights";
import type { TextbookCard, TextbookChapter, TextbookPart, TextbookSection } from "@/lib/types";
import styles from "./textbook-highlights.module.css";

const LAST_SECTION_KEY = "study:textbook:last-section";
const EMPTY_HIGHLIGHTS: TextbookHighlight[] = [];

type PendingHighlight =
  | { kind: "valid"; cardId: string; quote: string; x: number; y: number; placement: "above" | "below" }
  | { kind: "hint"; message: string; x: number; y: number; placement: "above" | "below" };

function samePendingHighlight(a: PendingHighlight | null, b: PendingHighlight | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind || a.x !== b.x || a.y !== b.y || a.placement !== b.placement) return false;
  if (a.kind === "valid" && b.kind === "valid") return a.cardId === b.cardId && a.quote === b.quote;
  if (a.kind === "hint" && b.kind === "hint") return a.message === b.message;
  return false;
}

function floatingToolPoint(rect: DOMRect, width: number): { x: number; y: number; placement: "above" | "below" } {
  const half = width / 2 + 8;
  const maxX = Math.max(half, window.innerWidth - half);
  const x = Math.min(Math.max(rect.left + rect.width / 2, half), maxX);
  const placement = rect.top > 76 ? "above" : "below";
  const y = placement === "above" ? rect.top - 10 : rect.bottom + 10;
  return { x, y, placement };
}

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
  const [highlightsByCard, setHighlightsByCard] = useState<Record<string, TextbookHighlight[]>>({});
  const [highlightNotice, setHighlightNotice] = useState<
    { kind: "missing" } | { kind: "error"; message: string } | null
  >(null);
  const [highlightsTick, setHighlightsTick] = useState(0);
  const [pendingHighlight, setPendingHighlight] = useState<PendingHighlight | null>(null);
  const [savingHighlight, setSavingHighlight] = useState(false);
  const [removingHighlightId, setRemovingHighlightId] = useState<string | null>(null);

  const [searchQ, setSearchQ] = useState("");
  const [pdfBusy, setPdfBusy] = useState(false);
  // 阅读区视图：知识卡（原有阅读/高亮/闪卡）或本章思维导图；切换章节时保持当前视图。
  const [readerView, setReaderView] = useState<ReaderView>("cards");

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
  const highlightMutationVersion = useRef(0);
  const mindmapPaneRef = useRef<HTMLDivElement | null>(null);
  // 离开知识卡时记下滚动位置，切回来且仍在同一节时恢复；不保存任何卡片/高亮数据。
  const cardsViewStateRef = useRef<{ sectionId: string | null; scrollY: number }>({ sectionId: null, scrollY: 0 });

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
  const sectionHighlightCount = useMemo(
    () => cards.reduce((total, card) => total + (highlightsByCard[card.id]?.length ?? 0), 0),
    [cards, highlightsByCard],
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

  // 教材卡片正文高亮：按当前章节的卡片加载当前用户的高亮记录。
  // 表尚未迁移时只设置轻提示，不抛错、不 console.error，也不阻塞教材阅读。
  useEffect(() => {
    if (!selectedSectionId || cardsLoading || cards.length === 0) return;
    if (cards.some((card) => card.section_id !== selectedSectionId)) return;
    const ids = cards.map((card) => card.id);
    let alive = true;
    const versionAtStart = highlightMutationVersion.current;
    (async () => {
      try {
        const { data, error } = await supabase
          .from("textbook_highlights")
          .select("*")
          .in("card_id", ids)
          .order("created_at", { ascending: true });
        if (!alive) return;
        if (error) {
          if (versionAtStart !== highlightMutationVersion.current) return;
          if (isHighlightsTableMissing(error)) setHighlightNotice({ kind: "missing" });
          else setHighlightNotice({ kind: "error", message: messageOf(error) });
          return;
        }
        if (versionAtStart !== highlightMutationVersion.current) {
          // 加载期间本地已有保存/删除，重新取一次，避免旧响应覆盖新状态。
          setHighlightsTick((value) => value + 1);
          return;
        }
        const grouped: Record<string, TextbookHighlight[]> = {};
        const idSet = new Set(ids);
        for (const row of (data || []) as TextbookHighlight[]) {
          if (!row || typeof row.id !== "string" || !idSet.has(row.card_id)) continue;
          (grouped[row.card_id] ||= []).push(row);
        }
        setHighlightsByCard(grouped);
        setHighlightNotice(null);
      } catch (error) {
        if (!alive) return;
        if (versionAtStart === highlightMutationVersion.current) {
          setHighlightNotice({ kind: "error", message: messageOf(error) });
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [selectedSectionId, cards, cardsLoading, supabase, highlightsTick]);

  // 选区监听：mouseup / keyup 立即检查，selectionchange 用 rAF 节流检查。
  // 选中的 quote 会先暂存到 state，再点浮动按钮保存；因此点击按钮导致选区折叠也不影响保存。
  useEffect(() => {
    type CaptureSource = "selectionchange" | "mouseup" | "keyup";
    let frame = 0;

    const commit = (next: PendingHighlight | null) => {
      setPendingHighlight((previous) => (samePendingHighlight(previous, next) ? previous : next));
    };

    const update = (source: CaptureSource) => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) {
        commit(null);
        return;
      }
      const range = selection.getRangeAt(0);
      if (range.collapsed) {
        commit(null);
        return;
      }
      const check = checkHighlightSelection(range);
      if (check.ok) {
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          commit(null);
          return;
        }
        commit({
          kind: "valid",
          cardId: check.cardId,
          quote: check.quote,
          ...floatingToolPoint(rect, 176),
        });
        return;
      }
      if (source !== "selectionchange" && check.inCard && check.message) {
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          commit(null);
          return;
        }
        commit({ kind: "hint", message: check.message, ...floatingToolPoint(rect, 300) });
        return;
      }
      if (source === "selectionchange" && check.inCard) {
        // 拖动选择时不要反复显示“太短/请在同一段内选择”之类提示；
        // 但鼠标/键盘松开后已经显示的提示，不要被随后的 selectionchange 立刻清掉。
        setPendingHighlight((previous) => (previous?.kind === "hint" ? previous : null));
        return;
      }
      commit(null);
    };

    const onSelectionChange = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        update("selectionchange");
      });
    };
    const onMouseUp = () => update("mouseup");
    const onKeyUp = () => update("keyup");
    const clear = () => commit(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") commit(null);
    };

    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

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
    if (!highlightedCardId || cardsLoading || readerView !== "cards") return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(highlightedCardId);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [highlightedCardId, cardsLoading, cards, readerView]);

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
    setPendingHighlight(null);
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

  function changeReaderView(next: ReaderView) {
    if (next === readerView) return;
    if (next === "mindmap") {
      cardsViewStateRef.current = { sectionId: selectedSectionId, scrollY: window.scrollY };
    }
    setReaderView(next);
    // 卡片被隐藏后，原文字选区浮出的高亮按钮不应继续留在页面上。
    setPendingHighlight(null);
    if (next === "mindmap") {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          mindmapPaneRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });
      return;
    }
    const saved = cardsViewStateRef.current;
    if (saved.sectionId === selectedSectionId && !highlightedCardId) {
      window.requestAnimationFrame(() => window.scrollTo({ top: saved.scrollY }));
    }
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

  function reloadHighlights() {
    setHighlightNotice(null);
    setHighlightsTick((value) => value + 1);
  }

  function clearPendingAfterSave(cardId: string, quote: string) {
    setPendingHighlight((previous) =>
      previous && previous.kind === "valid" && previous.cardId === cardId && previous.quote === quote
        ? null
        : previous,
    );
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && normalizeHighlightQuote(selection.toString()) === quote) {
      const range = selection.getRangeAt(0);
      if (findHighlightRoot(range.startContainer)?.getAttribute("data-highlight-root") === cardId) {
        selection.removeAllRanges();
      }
    }
  }

  async function saveHighlight(pending: Extract<PendingHighlight, { kind: "valid" }>) {
    if (savingHighlight) return;
    const checked = validateHighlightQuote(pending.quote);
    if (!checked.ok) {
      notifyToast(checked.message, "info");
      return;
    }
    const quote = checked.quote;
    const existing = highlightsByCard[pending.cardId] || [];
    if (existing.some((item) => normalizeHighlightQuote(item.quote) === quote)) {
      notifyToast("这段文字已经高亮过了", "info");
      clearPendingAfterSave(pending.cardId, quote);
      return;
    }

    setSavingHighlight(true);
    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) throw new Error("登录状态已失效，请重新登录。");
      const { data, error } = await supabase
        .from("textbook_highlights")
        .insert({ user_id: user.id, card_id: pending.cardId, quote })
        .select("*")
        .single();
      if (error) {
        if (error.code === "23505") {
          notifyToast("这段文字已经高亮过了", "info");
          setHighlightsTick((value) => value + 1);
          clearPendingAfterSave(pending.cardId, quote);
          return;
        }
        if (isHighlightsTableMissing(error)) {
          setHighlightNotice({ kind: "missing" });
          setPendingHighlight(null);
          notifyToast("高亮功能尚未启用：请先执行教材高亮迁移 SQL，再刷新页面。", "info");
          return;
        }
        throw error;
      }
      if (!data) throw new Error("保存后没有返回高亮记录，请刷新后重试。");
      const created = data as TextbookHighlight;
      highlightMutationVersion.current += 1;
      setHighlightsByCard((previous) => ({
        ...previous,
        [pending.cardId]: [...(previous[pending.cardId] || []), created],
      }));
      setHighlightNotice(null);
      notifyToast("已高亮选中文字", "success");
      clearPendingAfterSave(pending.cardId, quote);
    } catch (error) {
      notifyToast(`保存高亮失败：${messageOf(error)}`, "error");
    } finally {
      setSavingHighlight(false);
    }
  }

  async function removeHighlight(highlight: TextbookHighlight) {
    if (removingHighlightId) return;
    setRemovingHighlightId(highlight.id);
    try {
      const { data: deleted, error } = await supabase
        .from("textbook_highlights")
        .delete()
        .eq("id", highlight.id)
        .select("id");
      if (error) {
        if (isHighlightsTableMissing(error)) {
          setHighlightNotice({ kind: "missing" });
          notifyToast("高亮功能尚未启用：请先执行教材高亮迁移 SQL。", "info");
        } else {
          throw error;
        }
        return;
      }
      if (!deleted || deleted.length === 0) {
        notifyToast("未能移除这条高亮，已重新同步列表。", "info");
        setHighlightsTick((value) => value + 1);
        return;
      }
      highlightMutationVersion.current += 1;
      setHighlightsByCard((previous) => {
        const current = previous[highlight.card_id] || [];
        const remaining = current.filter((item) => item.id !== highlight.id);
        const next = { ...previous };
        if (remaining.length > 0) next[highlight.card_id] = remaining;
        else delete next[highlight.card_id];
        return next;
      });
      notifyToast("已移除高亮", "success");
    } catch (error) {
      notifyToast(`移除高亮失败：${messageOf(error)}`, "error");
    } finally {
      setRemovingHighlightId(null);
    }
  }

  async function openPdf() {
    if (!selectedChapter || pdfBusy) return;
    setPdfBusy(true);
    // 先在点击时同步打开空窗，避免等待签名链接期间被浏览器当成弹窗拦截。
    const popup = window.open("about:blank", "_blank");
    try {
      const bucket = process.env.NEXT_PUBLIC_SUPABASE_TEXTBOOK_BUCKET?.trim() || "textbook-pdf";
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(`${selectedChapter.id}.pdf`, 3600);
      if (error || !data?.signedUrl) {
        throw new Error(
          "需要应用最新迁移 202612270005_textbook_pdf_storage_read.sql，或 PDF 尚未导入/无权限",
        );
      }
      if (popup) {
        popup.opener = null;
        popup.location.href = data.signedUrl;
      } else {
        // 带 noopener 时 window.open 按规范返回 null，不能据此判断是否被拦截。
        window.open(data.signedUrl, "_blank", "noopener,noreferrer");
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
              <ReaderViewSwitch
                value={readerView}
                onChange={changeReaderView}
                disabled={!selectedChapter || !selectedSection}
              />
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

                <div ref={mindmapPaneRef} className={mindmapStyles.pane} hidden={readerView !== "mindmap"}>
                  <ChapterMindMap
                    key={selectedChapter.id}
                    chapterId={selectedChapter.id}
                    chapterTitle={selectedChapter.title}
                    onShowCards={() => changeReaderView("cards")}
                  />
                </div>

                {/* 知识卡视图只用 hidden 隐藏、不卸载：高亮、闪卡、章节笔记与卡片 DOM 状态都原样保留。 */}
                <div className={mindmapStyles.cardsPane} hidden={readerView === "mindmap"}>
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

                    {cards.length > 0 && highlightNotice ? (
                      <div className={styles.notice} role="status">
                        <Info size={14} aria-hidden="true" className={styles.noticeIcon} />
                        <span className={styles.noticeText}>
                          {highlightNotice.kind === "missing" ? (
                            <>
                              高亮功能尚未启用：请先在 Supabase SQL Editor 执行迁移{" "}
                              <code className={styles.noticeCode}>
                                supabase/migrations/202612260003_textbook_highlights.sql
                              </code>
                              ，再点“重新加载”。
                            </>
                          ) : (
                            <>我的高亮加载失败：{highlightNotice.message}</>
                          )}
                        </span>
                        <button type="button" className={styles.noticeButton} onClick={reloadHighlights}>
                          重新加载
                        </button>
                      </div>
                    ) : cards.length > 0 ? (
                      <div className={styles.readerTip}>
                        <Highlighter size={13} aria-hidden="true" className={styles.readerTipIcon} />
                        <span>
                          在卡片正文中拖选同一段内的文字，点击浮出的按钮即可保存高亮；每条高亮都可以在卡片下方移除。
                        </span>
                        {sectionHighlightCount > 0 ? (
                          <span className={styles.readerTipCount}>本节已高亮 {sectionHighlightCount} 条</span>
                        ) : null}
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
                            const cardHighlights = highlightsByCard[card.id] ?? EMPTY_HIGHLIGHTS;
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
                                    <div className={styles.bodyWrap} data-highlight-root={card.id}>
                                      <Markdown className="knowledge-body" highlights={cardHighlights}>{card.content_md}</Markdown>
                                    </div>
                                  ) : (
                                    <div className="card-empty-note">
                                      <FileText size={17} />
                                      <span>原书此处以图表或图片为主，正文未识别。请通过右上角“PDF 参考”查看第 {card.page_start || selectedChapter.pdf_page_start} 页。</span>
                                    </div>
                                  )}
                                  {cardHighlights.length > 0 ? (
                                    <section className={styles.list} aria-label="我的高亮">
                                      <div className={styles.listHead}>
                                        <Highlighter size={13} aria-hidden="true" />
                                        <span>我的高亮</span>
                                        <span className={styles.listCount}>{cardHighlights.length}</span>
                                      </div>
                                      <ul className={styles.items}>
                                        {cardHighlights.map((highlight) => (
                                          <li key={highlight.id} className={styles.item}>
                                            <span className={styles.quote} title={highlight.quote}>“{highlight.quote}”</span>
                                            <button
                                              type="button"
                                              className={styles.remove}
                                              onClick={() => removeHighlight(highlight)}
                                              disabled={removingHighlightId === highlight.id}
                                              aria-label={`移除高亮：${highlight.quote}`}
                                            >
                                              <Trash2 size={12} aria-hidden="true" />
                                              {removingHighlightId === highlight.id ? "移除中…" : "移除"}
                                            </button>
                                          </li>
                                        ))}
                                      </ul>
                                    </section>
                                  ) : null}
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
                </div>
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

      {pendingHighlight
        ? createPortal(
            pendingHighlight.kind === "valid" ? (
              <button
                type="button"
                className={styles.toolbar}
                style={{
                  left: pendingHighlight.x,
                  top: pendingHighlight.y,
                  transform:
                    pendingHighlight.placement === "above" ? "translate(-50%, -100%)" : "translate(-50%, 0)",
                }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void saveHighlight(pendingHighlight)}
                disabled={savingHighlight}
              >
                {savingHighlight ? (
                  <Spinner />
                ) : (
                  <Highlighter size={14} aria-hidden="true" className={styles.toolbarIcon} />
                )}
                {savingHighlight ? "保存中…" : "高亮选中文字"}
              </button>
            ) : (
              <div
                className={styles.hintPill}
                role="status"
                style={{
                  left: pendingHighlight.x,
                  top: pendingHighlight.y,
                  transform:
                    pendingHighlight.placement === "above" ? "translate(-50%, -100%)" : "translate(-50%, 0)",
                }}
              >
                <Info size={12} aria-hidden="true" className={styles.hintIcon} />
                <span>{pendingHighlight.message}</span>
              </div>
            ),
            document.body,
          )
        : null}
    </>
  );
}
