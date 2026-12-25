"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, BookOpen, FileText, NotebookPen, Search } from "lucide-react";
import { EmptyState, InlineError, LoadingBlock, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

type CardHit = {
  id: string;
  section_id: string;
  chapter_id: string;
  title: string;
  content_md: string;
  section_title: string;
  chapter_title: string;
  part_title: string;
  page_start: number | null;
  page_end: number | null;
};

type Hit = {
  key: string;
  kind: "card" | "note";
  title: string;
  context: string;
  snippet: { before: string; match: string; after: string };
  href: string;
  page: number | null;
};

function stripMarkdown(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~|]/g, " ")
    .replace(/\$([^$]+)\$/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function makeSnippet(text: string, query: string): { before: string; match: string; after: string } {
  const plain = stripMarkdown(text);
  const lower = plain.toLowerCase();
  const needle = query.toLowerCase();
  const at = lower.indexOf(needle);
  if (at < 0) {
    return { before: plain.slice(0, 150), match: "", after: plain.length > 150 ? "…" : "" };
  }
  const start = Math.max(0, at - 62);
  const end = Math.min(plain.length, at + needle.length + 92);
  return {
    before: `${start > 0 ? "…" : ""}${plain.slice(start, at)}`,
    match: plain.slice(at, at + needle.length),
    after: `${plain.slice(at + needle.length, end)}${end < plain.length ? "…" : ""}`,
  };
}

export default function SearchPage() {
  const supabase = useMemo(() => createClient(), []);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);

  const runSearch = useCallback(
    async (term: string) => {
      setLoading(true);
      setError("");
      setSearched(true);
      try {
        const [cardsRes, notesRes, chaptersRes, sectionsRes, partsRes] = await Promise.all([
          supabase.rpc("search_textbook_cards", { p_query: term }),
          supabase.from("chapter_notes").select("chapter_id,content_md,updated_at"),
          supabase.from("textbook_chapters").select("id,part_id,title,sort_order").order("sort_order"),
          supabase.from("textbook_sections").select("id,chapter_id,sort_order").order("sort_order"),
          supabase.from("textbook_parts").select("id,title,sort_order").order("sort_order"),
        ]);
        const firstError = cardsRes.error || notesRes.error || chaptersRes.error || sectionsRes.error || partsRes.error;
        if (firstError) throw firstError;

        const chapters = (chaptersRes.data || []) as { id: string; part_id: string; title: string; sort_order: number }[];
        const sections = (sectionsRes.data || []) as { id: string; chapter_id: string; sort_order: number }[];
        const parts = (partsRes.data || []) as { id: string; title: string }[];
        const chapterById = new Map(chapters.map((c) => [c.id, c]));
        const partById = new Map(parts.map((p) => [p.id, p]));
        const firstSectionByChapter = new Map<string, string>();
        for (const sec of sections) {
          if (!firstSectionByChapter.has(sec.chapter_id)) firstSectionByChapter.set(sec.chapter_id, sec.id);
        }

        const cardHits: Hit[] = ((cardsRes.data || []) as CardHit[]).map((card) => ({
          key: `card-${card.id}`,
          kind: "card",
          title: card.title,
          context: `${card.part_title} · ${card.chapter_title} · ${card.section_title}`,
          snippet: makeSnippet(card.content_md || card.title, term),
          href: `/textbook?section=${encodeURIComponent(card.section_id)}&card=${encodeURIComponent(card.id)}`,
          page: card.page_start,
        }));

        const needle = term.toLowerCase();
        const noteHits: Hit[] = ((notesRes.data || []) as { chapter_id: string; content_md: string; updated_at: string }[])
          .filter((note) => note.content_md.toLowerCase().includes(needle))
          .map((note) => {
            const chapter = chapterById.get(note.chapter_id);
            const sectionId = firstSectionByChapter.get(note.chapter_id);
            return {
              key: `note-${note.chapter_id}`,
              kind: "note" as const,
              title: chapter?.title || "章节笔记",
              context: `${chapter ? partById.get(chapter.part_id)?.title || "教材" : "教材"} · 我的章节笔记`,
              snippet: makeSnippet(note.content_md, term),
              href: sectionId ? `/textbook?section=${encodeURIComponent(sectionId)}&note=1` : "/textbook",
              page: null,
            };
          });

        setHits([...noteHits, ...cardHits]);
      } catch (err) {
        setHits([]);
        setError(err instanceof Error ? err.message : "搜索时遇到问题，请确认数据库迁移已执行。");
      } finally {
        setLoading(false);
      }
    },
    [supabase],
  );

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("q")?.trim() || "";
    setInput(initial);
    if (initial) setQuery(initial);
  }, []);

  useEffect(() => {
    if (!query) {
      setSearched(false);
      setHits([]);
      return;
    }
    runSearch(query);
  }, [query, runSearch]);

  function goSearch(term: string) {
    const clean = term.trim();
    setInput(clean);
    if (!clean) {
      setQuery("");
      setSearched(false);
      window.history.replaceState(null, "", "/search");
      return;
    }
    setQuery(clean);
    window.history.replaceState(null, "", `/search?q=${encodeURIComponent(clean)}`);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    goSearch(input);
  }

  const cardCount = hits.filter((h) => h.kind === "card").length;
  const noteCount = hits.filter((h) => h.kind === "note").length;

  return (
    <>
      <PageHeader
        kicker="SEARCH · 教材与笔记"
        title="搜一搜，把散落的线索连起来。"
        description="搜索范围仅包括教材知识点标题与正文，以及你自己的章节笔记。不会搜索题目库或网络内容。"
        actions={
          <Link href="/textbook" className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} /> 回到教材
          </Link>
        }
      />

      <section className="panel search-panel animate-enter">
        <form className="search-hero-form" onSubmit={onSubmit} role="search">
          <Search size={19} aria-hidden="true" />
          <input
            aria-label="搜索教材知识点与章节笔记"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="例如：肿瘤标志物、TNM 分期、免疫检查点…"
            autoFocus
          />
          <button type="submit" className="btn btn-primary">
            搜索
          </button>
        </form>
        <div className="search-suggestions">
          <span>试试</span>
          {["肿瘤标志物", "TNM 分期", "免疫治疗", "癌痛", "流行病学"].map((term) => (
            <button type="button" key={term} className="chip" onClick={() => goSearch(term)}>
              {term}
            </button>
          ))}
        </div>
      </section>

      {loading ? (
        <div className="panel" style={{ marginTop: 18 }}>
          <LoadingBlock label={`正在搜索“${query}”…`} />
        </div>
      ) : error ? (
        <div className="panel" style={{ marginTop: 18, padding: 18 }}>
          <InlineError>搜索失败：{error}</InlineError>
        </div>
      ) : !searched ? (
        <div className="panel" style={{ marginTop: 18 }}>
          <EmptyState
            icon={<Search size={22} />}
            title="从一个关键词开始"
            description="输入你正在想的概念、疾病或治疗方式。结果会标明来源，并给出匹配片段；点击即可回到阅读页定位。"
          />
        </div>
      ) : hits.length === 0 ? (
        <div className="panel" style={{ marginTop: 18 }}>
          <EmptyState
            icon={<FileText size={22} />}
            title={`没有找到与“${query}”相关的内容`}
            description="可以换一个更短的关键词，或尝试它的同义表达。注意：这里只检索教材和你的章节笔记。"
          >
            <Link href="/textbook" className="btn btn-secondary btn-sm">
              <BookOpen size={14} /> 回教材里找
            </Link>
          </EmptyState>
        </div>
      ) : (
        <div className="search-results animate-enter-delay">
          <div className="search-summary">
            <p>
              找到 <strong>{hits.length}</strong> 条与“{query}”相关的内容
            </p>
            <div className="search-counts">
              <span>
                <NotebookPen size={13} /> 章节笔记 {noteCount}
              </span>
              <span>
                <BookOpen size={13} /> 知识点 {cardCount}
              </span>
            </div>
          </div>
          <div className="search-hit-list">
            {hits.map((hit) => (
              <Link key={hit.key} href={hit.href} className={`search-hit panel ${hit.kind === "note" ? "is-note" : ""}`}>
                <div className="search-hit-top">
                  <span className={`search-source ${hit.kind === "note" ? "note" : ""}`}>{hit.kind === "note" ? "章节笔记" : "教材知识点"}</span>
                  <span className="search-hit-context">{hit.context}</span>
                  {hit.page ? <span className="search-hit-page">p.{hit.page}</span> : null}
                </div>
                <h2>{hit.title}</h2>
                <p className="search-snippet">
                  {hit.snippet.before}
                  {hit.snippet.match ? <mark>{hit.snippet.match}</mark> : null}
                  {hit.snippet.after}
                </p>
                <span className="search-hit-go">
                  {hit.kind === "note" ? "打开章节笔记" : "定位到知识卡"} <ArrowUpRight size={14} />
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
