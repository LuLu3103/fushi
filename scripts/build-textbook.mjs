#!/usr/bin/env node
/**
 * 将《临床肿瘤学（第五版）》的 MinerU JSON 与 PDF 书签整理为：
 *   部/篇 → 章 → 节 → 知识点卡片
 *
 * 教材原文只进入本地 教材/derived/（已被 .gitignore 排除），不会提交到 GitHub。
 * 运行：npm run content:build
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { mergeParagraphBlocks } from "./lib/textbook-format.mjs";

const ROOT = process.cwd();
const TEXTBOOK_DIR = path.join(ROOT, "教材");
const DERIVED_DIR = path.join(TEXTBOOK_DIR, "derived");
const OUTLINE_PATH = path.join(ROOT, "content", "textbook-outline.json");
const parseWarnings = [];
let noiseDropped = 0;
let referenceBlocksDropped = 0;
let imageBlocksDropped = 0;
let tableCount = 0;

const SOURCE_FILES = [
  { key: "上", offset: 0, match: "（上）.json" },
  { key: "中", offset: 100, match: "（中）.json" },
  { key: "下", offset: 300, match: "（下）.json" },
];

function normalizeSpace(value) {
  return value.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim();
}
function compact(value) {
  return normalizeSpace(value).replace(/\s+/g, "");
}
function pad(value, length = 2) {
  return String(value).padStart(length, "0");
}
function prettyTitle(raw) {
  return normalizeSpace(raw)
    .replace(/^第([一二三四五六七八九十百零〇\d]+)章\s*/, "第$1章 ")
    .replace(/^第([一二三四五六七八九十百零〇\d]+)节\s*/, "第$1节 ");
}

const CJK_NUM = "一二三四五六七八九十百零〇";
const RE = {
  chapter: new RegExp(`^第\\s*[${CJK_NUM}\\d]+\\s*章`),
  section: new RegExp(`^第\\s*[${CJK_NUM}\\d]+\\s*节`),
  cnTop: new RegExp(`^[${CJK_NUM}]+\\s*[、，,]`),
  cnParen: new RegExp(`^[（(]\\s*[${CJK_NUM}]+\\s*[）)]`),
  arDot: /^\d{1,2}\s*[.．、]\s*/,
  arParen: /^[（(]\s*\d{1,2}\s*[）)]\s*/,
  arRParen: /^\d{1,2}\s*[）)]\s*/,
  reference: /^参考文献\s*$/,
};

function readOutline() {
  if (!fs.existsSync(OUTLINE_PATH)) {
    throw new Error("缺少 content/textbook-outline.json；请先从 PDF 书签生成章节目录。");
  }
  return JSON.parse(fs.readFileSync(OUTLINE_PATH, "utf8"));
}

function loadPages() {
  const pages = new Map();
  const sources = [];
  for (const source of SOURCE_FILES) {
    const file = fs.readdirSync(TEXTBOOK_DIR).find((f) => f.endsWith(source.match));
    if (!file) throw new Error(`教材目录中找不到 ${source.match}`);
    const jsonPath = path.join(TEXTBOOK_DIR, file);
    const stat = fs.statSync(jsonPath);
    const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    if (!Array.isArray(data.pdf_info)) throw new Error(`${file} 不是预期的 MinerU 结构`);
    for (const page of data.pdf_info) {
      const physical = source.offset + page.page_idx + 1;
      if (pages.has(physical)) throw new Error(`页码重复：${physical}`);
      pages.set(
        physical,
        (page.preproc_blocks || []).map((block, blockOrder) => ({
          ...block,
          page: physical,
          blockOrder,
          pageWidth: page.page_size?.[0] || 612,
          pageHeight: page.page_size?.[1] || 824,
        })),
      );
    }
    sources.push({ file, bytes: stat.size, pages: data.pdf_info.length });
  }
  sources.push({
    file: fs.readdirSync(TEXTBOOK_DIR).find((f) => f.endsWith(".pdf")) || "",
    bytes: (fs.readdirSync(TEXTBOOK_DIR).find((f) => f.endsWith(".pdf")) ? fs.statSync(path.join(TEXTBOOK_DIR, fs.readdirSync(TEXTBOOK_DIR).find((f) => f.endsWith(".pdf")))).size : 0),
    pages: 473,
  });
  return { pages, sources };
}

function blockTexts(block) {
  if (block.type === "table") {
    const bodies = (block.blocks || []).filter((b) => b.type === "table_body");
    return bodies.flatMap((b) => (b.lines || []).flatMap((l) => l.spans || [])).map((s) => s.html || s.content || "");
  }
  return (block.lines || []).flatMap((line) => (line.spans || []).map((span) => span.content || ""));
}
function blockText(block) {
  return normalizeSpace(blockTexts(block).join(""));
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'");
}

function cleanInlineHtml(text) {
  let s = text.replace(/<eq>([\s\S]*?)<\/eq>/gi, (_m, eq) => `$${eq.replace(/<[^>]+>/g, "").trim()}$`);
  s = s.replace(/<br\s*\/?>/gi, " ");
  s = s.replace(/<sub>([\s\S]*?)<\/sub>/gi, "$1");
  s = s.replace(/<sup>([\s\S]*?)<\/sup>/gi, "$1");
  s = s.replace(/<[^>]+>/g, "");
  return normalizeSpace(decodeEntities(s));
}

function tableToMarkdown(block) {
  tableCount += 1;
  const captionParts = [];
  let html = "";
  for (const sub of block.blocks || []) {
    if (sub.type === "table_caption") {
      const t = normalizeSpace((sub.lines || []).flatMap((l) => (l.spans || []).map((s) => s.content || "")).join(""));
      if (t) captionParts.push(t);
    }
    if (sub.type === "table_body") {
      for (const line of sub.lines || []) {
        for (const span of line.spans || []) {
          if (span.type === "table" && span.html) html += span.html;
        }
      }
    }
  }
  if (!html) {
    // 少数表格被 OCR 归入普通文本，保留可读的文字，不丢内容。
    return [captionParts.join(" "), blockText(block)].filter(Boolean).join("\n\n");
  }
  const trs = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  const grid = [];
  const cellRe = /<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  for (let r = 0; r < trs.length; r += 1) {
    const cells = [...trs[r][1].matchAll(cellRe)];
    grid[r] ||= [];
    let c = 0;
    for (const cell of cells) {
      while (grid[r][c] !== undefined) c += 1;
      const attrs = cell[2] || "";
      const colspan = Math.max(1, Number((attrs.match(/colspan\s*=\s*["']?(\d+)/i) || [])[1] || 1));
      const rowspan = Math.max(1, Number((attrs.match(/rowspan\s*=\s*["']?(\d+)/i) || [])[1] || 1));
      const value = cleanInlineHtml(cell[3]).replace(/\|/g, "\\|");
      for (let i = 0; i < rowspan; i += 1) {
        grid[r + i] ||= [];
        for (let j = 0; j < colspan; j += 1) {
          if (grid[r + i][c + j] === undefined) grid[r + i][c + j] = value;
        }
      }
      c += colspan;
    }
  }
  if (grid.length === 0) return captionParts.join("\n\n");
  const cols = Math.max(1, ...grid.map((row) => row.length));
  const rows = grid.map((row) => {
    const normalized = [];
    for (let i = 0; i < cols; i += 1) normalized.push(row[i] === undefined ? "" : String(row[i]).replace(/\s+/g, " ").trim());
    return `| ${normalized.join(" | ")} |`;
  });
  const separator = `| ${Array(cols).fill("---").join(" | ")} |`;
  const table = [rows[0], separator, ...rows.slice(1)].join("\n");
  return [captionParts.length ? `**${captionParts.join(" ")}**` : "", table].filter(Boolean).join("\n\n");
}

function formatBlock(block) {
  if (block.kind === "subheading") return `#### ${normalizeSpace(block.text)}`;
  if (block.type === "table") return tableToMarkdown(block);
  if (block.type === "interline_equation") {
    const eq = blockText(block).replace(/\s+/g, " ").trim();
    return eq ? `$$\n${eq}\n$$` : "";
  }
  if (block.type === "code") {
    const code = blockText(block);
    return code ? `\`\`\`\n${code}\n\`\`\`` : "";
  }
  if (block.type === "title" || block.type === "text" || block.type === "ref_text" || block.type === "caption") {
    const text = cleanInlineHtml(blockText(block));
    if (!text) return "";
    // 页码或条状标题残留不进入正文。
    if (/^\d{1,3}$/.test(text)) return "";
    return block.kind === "caption" ? `*${text}*` : text;
  }
  return "";
}

function formatBlocks(blocks) {
  return mergeParagraphBlocks(
    blocks.map((block) => ({
      text: formatBlock(block),
      type: block.kind === "subheading" ? "subheading" : block.type,
    })),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function classifyTitle(text) {
  const t = normalizeSpace(text);
  if (!t) return { kind: "content", title: "" };
  if (RE.chapter.test(t)) return { kind: "chapter", title: t };
  if (RE.section.test(t)) return { kind: "section", title: t };
  if (RE.reference.test(t)) return { kind: "reference", title: t };
  if (RE.cnTop.test(t)) return { kind: "cnTop", title: t };
  if (RE.cnParen.test(t)) return { kind: "cnParen", title: t };
  if (RE.arDot.test(t)) return { kind: "arCard", title: t };
  if (RE.arParen.test(t) || RE.arRParen.test(t)) return { kind: "subheading", title: t };
  if (/^(附?表|图|视频)\s*[\d一二三四五六七八九十]/.test(t)) return { kind: "caption", title: t };
  return { kind: "content", title: t };
}

function isRunningHeader(text, chapter, section) {
  const c = compact(text);
  if (!c) return true;
  if (/^\d*[·•]?临床肿瘤学(?:[（(]第五版[）)])?$/.test(c)) return true;
  if (/^临床肿瘤学(?:[（(]第五版[）)])?$/.test(c)) return true;
  if (c === "总论" || c === "各论") return true;
  const ch = compact(chapter.title).replace(/^第[一二三四五六七八九十]+章/, "");
  const se = compact(section.title).replace(/^第[一二三四五六七八九十]+节/, "");
  if (ch && (c === compact(chapter.title) || c === ch)) return true;
  if (se && (c === compact(section.title) || c === se)) return true;
  return false;
}

function classifyBlock(block, context) {
  if (block.type === "image" || block.type === "chart") return { drop: "image" };
  if (block.type === "ref_text") return { drop: "ref" };
  if (!["title", "text", "table", "interline_equation", "code"].includes(block.type)) {
    return { drop: "other" };
  }
  const text = blockText(block);
  if (block.type === "text" && (/^\d{1,3}$/.test(text.trim()) || isRunningHeader(text, context.chapter, context.section))) {
    return { drop: "noise" };
  }
  if (block.type === "title") {
    const cls = classifyTitle(text);
    if (isRunningHeader(text, context.chapter, context.section)) return { drop: "noise" };
    if (cls.kind === "reference" || cls.kind === "chapter" || cls.kind === "section") {
      return { drop: "heading", head: cls };
    }
    if (cls.kind === "cnTop" || cls.kind === "cnParen" || cls.kind === "arCard" || cls.kind === "subheading") {
      return { kind: cls.kind, title: cls.title };
    }
    if (cls.kind === "caption") return { kind: "caption", title: cls.title };
    return { kind: "paragraph", title: cls.title };
  }
  if (block.type === "table") return { kind: "content" };
  return { kind: "content" };
}

function rangeOf(blocks, fallbackPage) {
  const pages = blocks.map((b) => b.page).filter((n) => Number.isFinite(n));
  if (pages.length === 0) return { start: fallbackPage, end: fallbackPage };
  return { start: Math.min(...pages), end: Math.max(...pages) };
}

/**
 * MinerU 的文字块顺序在双栏页上偶尔跨栏错位（甚至把下一节标题插到上一节正文之前）。
 * 对确认是双栏的页面，按 PDF 坐标做“全宽元素切带 → 每带先左栏从上到下、再右栏从上到下”
 * 的版面阅读顺序还原。单栏页保留 MinerU 原顺序，不做猜测。
 */
function layoutOrder(blocks) {
  if (!Array.isArray(blocks) || blocks.length < 2) return blocks;
  const located = blocks.filter((b) => Array.isArray(b.bbox) && b.bbox.length === 4);
  if (located.length < 4) return blocks;
  const width = located[0].pageWidth || 612;
  const mid = width / 2;
  const leftCount = located.filter((b) => b.bbox[2] <= mid + 8).length;
  const rightCount = located.filter((b) => b.bbox[0] >= mid - 8).length;
  if (leftCount < 2 || rightCount < 2) return blocks;

  const byY = (a, b) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0];
  const sorted = [...blocks].sort((a, b) => {
    const ay = Array.isArray(a.bbox) ? a.bbox[1] : 0;
    const by = Array.isArray(b.bbox) ? b.bbox[1] : 0;
    const ax = Array.isArray(a.bbox) ? a.bbox[0] : 0;
    const bx = Array.isArray(b.bbox) ? b.bbox[0] : 0;
    return ay - by || ax - bx || (a.blockOrder || 0) - (b.blockOrder || 0);
  });
  const isFullWidth = (b) => Array.isArray(b.bbox) && b.bbox[0] < mid - 8 && b.bbox[2] > mid + 8;
  const inLeft = (b) => (Array.isArray(b.bbox) ? (b.bbox[0] + b.bbox[2]) / 2 < mid : true);
  const out = [];
  let band = [];
  const flush = () => {
    if (!band.length) return;
    const left = band.filter(inLeft).sort(byY);
    const right = band.filter((b) => !inLeft(b)).sort(byY);
    out.push(...left, ...right);
    band = [];
  };
  for (const block of sorted) {
    if (isFullWidth(block)) {
      flush();
      out.push(block);
    } else {
      band.push(block);
    }
  }
  flush();
  return out;
}

/**
 * 双栏坐标排序后仍有个别标题与紧邻正文反转的情况，作为第二道保护：
 * MinerU 偶尔把标题排在它下面的正文之后（PDF 坐标仍显示标题在上方）。
 * 仅当标题与紧邻正文水平重叠且正文起点低于标题底部时，才把标题挪回正文之前；
 * 不按坐标重排整页，避免破坏双栏与跨栏标题的原有阅读顺序。
 */
function repairPageOrder(blocks) {
  if (!Array.isArray(blocks) || blocks.length < 2) return blocks;
  const out = [...blocks];
  const headingKind = (b) => {
    if (b.type !== "title") return null;
    const cls = classifyTitle(blockText(b));
    return ["arCard", "cnTop", "cnParen", "subheading", "caption", "section"].includes(cls.kind) ? cls.kind : null;
  };
  for (let i = 1; i < out.length; i += 1) {
    if (!headingKind(out[i])) continue;
    let moved = false;
    while (i > 0) {
      const prev = out[i - 1];
      if (headingKind(prev)) break;
      const hb = out[i].bbox;
      const pb = prev.bbox;
      if (!Array.isArray(hb) || !Array.isArray(pb)) break;
      const overlap = Math.min(hb[2], pb[2]) - Math.max(hb[0], pb[0]);
      const minWidth = Math.min(hb[2] - hb[0], pb[2] - pb[0]);
      const sameColumn = overlap >= Math.max(12, minWidth * 0.5);
      const bodyStartsBelowHeading = pb[1] >= hb[3] - 2 && hb[1] < pb[1];
      if (!(sameColumn && bodyStartsBelowHeading)) break;
      [out[i - 1], out[i]] = [out[i], out[i - 1]];
      i -= 1;
      moved = true;
    }
    // 交换后保持扫描位置有效
    if (moved) i += 1;
  }
  return out;
}

function processSection(sec, rawBlocks, globalCardCounter, chapterIdx) {
  // 先把块流整理成“中文一级 →（中文二级）→ 阿拉伯数字卡片”的临时树。
  const introBlocks = [];
  const rootCards = [];
  const topNodes = [];
  let top = null;
  let sub = null;
  let inCard = null;
  let cardOrder = 0;

  const newTop = (title, page, order, blocks = []) => {
    const node = { title, order, page, body: [], subs: [], cards: [], bodyBlocks: blocks };
    topNodes.push(node);
    return node;
  };
  const newSub = (title, page, order, blocks = []) => {
    const node = { title, order, page, body: [], cards: [], bodyBlocks: blocks };
    return node;
  };

  for (const block of rawBlocks) {
    const classified = classifyBlock(block, { chapter: sec.chapter, section: sec });
    if (classified.drop) {
      if (classified.drop === "ref" || (classified.drop === "heading" && classified.head?.kind === "reference")) referenceBlocksDropped += 1;
      if (classified.drop === "image") imageBlocksDropped += 1;
      if (classified.drop === "noise" || classified.drop === "other") noiseDropped += 1;
      if (classified.drop === "heading" && classified.head?.kind !== "reference") {
        const next = classified.head;
        if (next.kind === "section" && compact(next.title) !== compact(sec.title)) {
          parseWarnings.push(`第${sec._chapterNo}章 出现未匹配的节标题：${next.title}（p.${block.page}）`);
        }
      }
      continue;
    }
    const order = cardOrder++;

    if (classified.kind === "cnTop") {
      top = newTop(classified.title, block.page, order);
      sub = null;
      inCard = null;
      continue;
    }
    if (classified.kind === "cnParen") {
      if (!top) top = newTop(null, block.page, order);
      sub = newSub(classified.title, block.page, order);
      top.subs.push(sub);
      inCard = null;
      continue;
    }
    if (classified.kind === "arCard") {
      const card = { title: classified.title, order, page: block.page, blocks: [] };
      if (sub) sub.cards.push(card);
      else if (top) top.cards.push(card);
      else rootCards.push(card);
      inCard = card;
      continue;
    }
    if (classified.kind === "subheading") {
      const pseudo = { kind: "subheading", text: classified.title, page: block.page };
      if (inCard) inCard.blocks.push(pseudo);
      else if (sub) sub.body.push(pseudo);
      else if (top) top.body.push(pseudo);
      else introBlocks.push(pseudo);
      continue;
    }
    // 正文 / 表格 / 公式 / 被 OCR 误标成 title 的普通段落
    if (inCard) inCard.blocks.push(block);
    else if (sub) sub.body.push(block);
    else if (top) top.body.push(block);
    else introBlocks.push(block);
  }

  const cardsOut = [];
  let groupCounter = 0;
  const addGroup = (title, eyebrow, introBlocksArr, order, page) => {
    groupCounter += 1;
    return {
      key: `${sec.id}-g${pad(groupCounter, 3)}`,
      title: title || sec.title,
      eyebrow,
      intro_md: formatBlocks(introBlocksArr),
      order,
      page,
    };
  };
  const addCard = ({ title, blocks, order, page, group = null }) => {
    let startPage = page;
    let endPage = page;
    const actual = blocks.filter((b) => b.page);
    if (actual.length) {
      startPage = Math.min(page, ...actual.map((b) => b.page));
      endPage = Math.max(page, ...actual.map((b) => b.page));
    }
    globalCardCounter.n += 1;
    const content_md = formatBlocks(blocks);
    if (!content_md) parseWarnings.push(`第${chapterIdx}章《${sec.title}》卡片正文为空：${title}`);
    cardsOut.push({
      id: `card-${pad(globalCardCounter.n, 5)}`,
      chapter_id: sec.chapter_id,
      section_id: sec.id,
      group_key: group?.key || null,
      group_order: group ? group.order : null,
      group_eyebrow: group?.eyebrow || null,
      group_title: group?.title || null,
      group_intro_md: group && group._introEmitted ? null : group ? group.intro_md : null,
      sort_order: order,
      title,
      content_md,
      page_start: startPage,
      page_end: endPage,
      word_count: content_md.length,
    });
    if (group) {
      if (!group._introEmitted) group._introEmitted = true;
      // 只有该组第一张卡携带分组导语
    }
  };

  // 少数节（如第十三章第三节）整节没有数字编号小标题：把整节正文收成一张卡，
  // 避免正文被静默丢弃；标题沿用节标题，不编造内容。
  if (topNodes.length === 0 && rootCards.length === 0 && introBlocks.length > 0) {
    addCard({ title: sec.title, blocks: introBlocks, order: 0, page: sec.pdf_page_start });
    introBlocks.length = 0;
  }

  const intro_md = formatBlocks(introBlocks);

  for (const node of topNodes) {
    const hasTopCards = node.cards.length > 0;
    const hasSubCards = node.subs.some((s) => s.cards.length > 0);
    if (!hasTopCards && !hasSubCards) {
      // 只有中文一级标题、没有阿拉伯数字子目：它本身就是一张知识卡。
      const blocks = [...node.body];
      for (const s of node.subs) {
        blocks.push({ kind: "subheading", text: s.title, page: s.page }, ...s.body);
      }
      addCard({ title: node.title || sec.title, blocks, order: node.order, page: node.page });
      continue;
    }
    let pendingIntro = [...node.body];
    if (hasTopCards) {
      const group = addGroup(node.title, null, pendingIntro, node.order, node.page);
      pendingIntro = [];
      for (const c of node.cards) {
        addCard({ title: c.title, blocks: c.blocks, order: c.order, page: c.page, group });
      }
    }
    for (const s of node.subs) {
      if (s.cards.length > 0) {
        const intro = pendingIntro.length ? [...pendingIntro, ...s.body] : [...s.body];
        const group = addGroup(s.title, node.title, intro, s.order, s.page);
        pendingIntro = [];
        for (const c of s.cards) {
          addCard({ title: c.title, blocks: c.blocks, order: c.order, page: c.page, group });
        }
      } else {
        const blocks = [];
        if (pendingIntro.length && !hasTopCards) {
          blocks.push(...pendingIntro);
          pendingIntro = [];
        }
        blocks.push(...s.body);
        addCard({ title: s.title, blocks, order: s.order, page: s.page });
      }
    }
    if (pendingIntro.length) {
      // 极少数排版：组首没有卡片。把这段导语并入本节最后一张卡，避免静默丢失。
      const last = cardsOut[cardsOut.length - 1];
      if (last) {
        last.content_md = `${formatBlocks(pendingIntro)}\n\n${last.content_md}`.trim();
        last.word_count = last.content_md.length;
        parseWarnings.push(`第${chapterIdx}章《${sec.title}》组导语无卡片承接，已并入上一卡。`);
      } else {
        parseWarnings.push(`第${chapterIdx}章《${sec.title}》存在未归属导语。`);
      }
    }
  }
  for (const c of rootCards) {
    addCard({ title: c.title, blocks: c.blocks, order: c.order, page: c.page });
  }
  cardsOut.sort((a, b) => a.sort_order - b.sort_order);
  return { intro_md, cards: cardsOut };
}

function main() {
  fs.mkdirSync(DERIVED_DIR, { recursive: true });
  const outline = readOutline();
  const { pages, sources } = loadPages();
  const partsRaw = outline.filter((n) => n.type === "part");
  const chaptersRaw = outline.filter((n) => n.type === "chapter");
  const parts = partsRaw.map((p, i) => ({ id: `part-${pad(i + 1)}`, title: p.title, sort_order: i + 1, page: p.page }));

  const chapters = chaptersRaw.map((c, i) => {
    const part = [...parts].reverse().find((p) => p.page <= c.page) || parts[0];
    const next = chaptersRaw[i + 1];
    return {
      id: `ch-${pad(i + 1)}`,
      part_id: part.id,
      title: prettyTitle(c.title),
      sort_order: i + 1,
      _rawTitle: c.title,
      pdf_page_start: c.page,
      pdf_page_end: next ? next.page - 1 : 473,
      intro_md: "",
      sections: [],
      _chapterNo: i + 1,
    };
  });

  for (const chapter of chapters) {
    const secsRaw = outline.filter((n) => n.type === "section" && n.parent === chapter._rawTitle);
    if (secsRaw.length === 0) {
      chapter.sections.push({
        id: `${chapter.id}-sec-all`,
        chapter_id: chapter.id,
        title: "全章内容",
        sort_order: 1,
        pdf_page_start: chapter.pdf_page_start,
        pdf_page_end: chapter.pdf_page_end,
        intro_md: "",
        is_virtual: true,
        _chapterNo: chapter._chapterNo,
        _chapter: chapter,
        chapter,
      });
    } else {
      secsRaw.forEach((s, idx) => {
        const next = secsRaw[idx + 1];
        chapter.sections.push({
          id: `${chapter.id}-sec-${pad(idx + 1)}`,
          chapter_id: chapter.id,
          title: prettyTitle(s.title),
          sort_order: idx + 1,
          pdf_page_start: s.page,
          pdf_page_end: next ? next.page - 1 : chapter.pdf_page_end,
          intro_md: "",
          is_virtual: false,
          _chapterNo: chapter._chapterNo,
          _chapter: chapter,
          chapter,
        });
      });
    }
  }

  const sections = [];
  const cards = [];
  const globalCardCounter = { n: 0 };
  const sectionStats = [];
  let chapterIntroCarry = 0;

  for (const chapter of chapters) {
    const secs = chapter.sections;
    const buckets = secs.map(() => []);
    let introBlocks = [];
    let started = Boolean(secs[0].is_virtual);
    let current = started ? 0 : -1;
    let inRefs = false;
    const normTitle = new Map(secs.map((s, i) => [compact(s.title), i]));

    for (let pageNo = chapter.pdf_page_start; pageNo <= chapter.pdf_page_end; pageNo += 1) {
      const pageBlocks = repairPageOrder(layoutOrder(pages.get(pageNo) || []));
      for (const block of pageBlocks) {
        const text = block.type === "table" ? "" : blockText(block);
        const isTitle = block.type === "title";
        if (block.type === "ref_text") {
          referenceBlocksDropped += 1;
          continue;
        }
        if (isTitle && RE.chapter.test(text)) continue;

        if (isTitle && RE.section.test(text)) {
          const idx = normTitle.get(compact(text));
          if (idx !== undefined) {
            current = idx;
            started = true;
            inRefs = false;
            if (secs[idx].is_virtual) {
              // 虚拟节不会被书签命中
            }
            continue;
          }
          // 节标题在 OCR 中偶有缺失或轻微错字：不凭猜测改标题，只跳过标题块。
          if (!started && pageNo >= secs[0].pdf_page_start) {
            started = true;
            current = 0;
          }
          continue;
        }
        if (!started && pageNo >= secs[0].pdf_page_start) {
          started = true;
          current = 0;
        }
        if (isTitle && compact(text) === "参考文献") {
          inRefs = true;
          referenceBlocksDropped += 1;
          continue;
        }
        if (inRefs) {
          referenceBlocksDropped += 1;
          continue;
        }
        if (!started) {
          introBlocks.push(block);
        } else if (current >= 0) {
          buckets[current].push(block);
        }
      }
    }

    // 章节导语：只包含第一张书签节之前的正文。虚拟节没有额外的章导语。
    if (introBlocks.length) {
      chapter.intro_md = formatBlocks(introBlocks);
      chapterIntroCarry += 1;
    }

    for (let i = 0; i < secs.length; i += 1) {
      const sec = secs[i];
      const parsed = processSection(sec, buckets[i], globalCardCounter, chapter._chapterNo);
      sec.intro_md = parsed.intro_md;
      cards.push(...parsed.cards);
      sections.push(sec);
      sectionStats.push({
        chapter_id: chapter.id,
        chapter_title: chapter.title,
        section_id: sec.id,
        section_title: sec.title,
        is_virtual: sec.is_virtual,
        pages: [sec.pdf_page_start, sec.pdf_page_end],
        cards: parsed.cards.length,
        blocks: buckets[i].length,
      });
    }
  }

  const cleanChapters = chapters.map((c) => ({
    id: c.id,
    part_id: c.part_id,
    title: c.title,
    sort_order: c.sort_order,
    pdf_page_start: c.pdf_page_start,
    pdf_page_end: c.pdf_page_end,
    intro_md: c.intro_md,
  }));
  const cleanSections = sections.map((s) => ({
    id: s.id,
    chapter_id: s.chapter_id,
    title: s.title,
    sort_order: s.sort_order,
    pdf_page_start: s.pdf_page_start,
    pdf_page_end: s.pdf_page_end,
    intro_md: s.intro_md,
    is_virtual: s.is_virtual,
  }));

  // 书签含 88 个节；第一章无节级书签，另设 1 个“全章内容”虚拟节，共 89 节。
  const expected = { parts: 2, chapters: 21, sections: 89 };
  const counts = {
    parts: parts.length,
    chapters: cleanChapters.length,
    sections: cleanSections.length,
    virtual_sections: cleanSections.filter((s) => s.is_virtual).length,
    cards: cards.length,
    groups: new Set(cards.filter((c) => c.group_key).map((c) => c.group_key)).size,
    cards_with_group: cards.filter((c) => c.group_key).length,
    standalone_cards: cards.filter((c) => !c.group_key).length,
    tables_converted: tableCount,
    block_stats: { noiseDropped, referenceBlocksDropped, imageBlocksDropped, chapters_with_intro: chapterIntroCarry },
  };

  if (counts.parts !== expected.parts) parseWarnings.push(`部数异常：${counts.parts}`);
  if (counts.chapters !== expected.chapters) parseWarnings.push(`章数异常：${counts.chapters}`);
  if (counts.sections !== expected.sections) parseWarnings.push(`节数异常：${counts.sections}（期望 ${expected.sections}）`);
  if (cards.length === 0) parseWarnings.push("没有生成任何知识点卡片");
  for (const s of sectionStats) if (s.cards === 0) parseWarnings.push(`节没有卡片：${s.chapter_title} / ${s.section_title}`);

  const sourceFingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify({ sources, counts: { parts: counts.parts, chapters: counts.chapters, sections: counts.sections, cards: counts.cards } }))
    .digest("hex")
    .slice(0, 16);

  const data = {
    meta: {
      title: "临床肿瘤学（第五版）",
      evidence: "PDF 书签用于层级与页码；MinerU JSON 用于正文、表格与公式。",
      generated_at: new Date().toISOString(),
      fingerprint: sourceFingerprint,
      structure: "部/篇 → 章 → 节 → 知识点（分组标题仅作分组）",
      counts,
      notes: [
        "第一章在 PDF 书签中没有节级条目，系统仅增加“全章内容”虚拟节承托，不推测节名。",
        "分组标题（一、… / （一）…）不单独成卡；若某中文编号下没有阿拉伯数字子目，则其本身作为一张知识卡。",
        "正文块仅在上一块未以句末标点结束且下一块为普通正文时合并为同一段；标题、列表、表格、公式、图注保持独立。",
        "插图不进入站内正文，按章通过 PDF 参考入口回看原书。",
        "参考文献列表不进入知识卡；正文中的表格转为 Markdown 表格。",
      ],
    },
    parts: parts.map(({ page, ...p }) => p),
    chapters: cleanChapters,
    sections: cleanSections,
    cards,
  };

  fs.writeFileSync(path.join(DERIVED_DIR, "textbook.json"), JSON.stringify(data), "utf8");
  fs.writeFileSync(
    path.join(DERIVED_DIR, "textbook.preview.json"),
    JSON.stringify({ ...data, cards: cards.slice(0, 5) }, null, 2),
    "utf8",
  );
  const report = {
    generated_at: data.meta.generated_at,
    counts,
    warnings: [...new Set(parseWarnings)],
    chapter_stats: chapters.map((c) => ({
      chapter: c.title,
      pages: `${c.pdf_page_start}-${c.pdf_page_end}`,
      sections: c.sections.length,
      cards: cards.filter((x) => x.chapter_id === c.id).length,
    })),
    section_stats: sectionStats,
    sources,
  };
  fs.writeFileSync(path.join(DERIVED_DIR, "textbook.report.json"), JSON.stringify(report, null, 2), "utf8");

  // 生成便于人工查看的审计报告（不包含教材原文）
  const md = [
    "# 教材整理审计报告",
    "",
    `生成时间：${data.meta.generated_at}`,
    "",
    "## 核对结果",
    "",
    "| 项目 | 数量 |",
    "| --- | ---: |",
    `| 部 | ${counts.parts} |`,
    `| 章 | ${counts.chapters} |`,
    `| 节（含 1 个虚拟节） | ${counts.sections} |`,
    `| 知识点卡片 | ${counts.cards} |`,
    `| 分组 | ${counts.groups} |`,
    `| Markdown 表格 | ${counts.tables_converted} |`,
    "",
    "## 整理规则",
    "",
    ...data.meta.notes.map((n) => `- ${n}`),
    "",
    "## 分章抽查表",
    "",
    "| 章 | 原书页码 | 节数 | 知识点卡片数 |",
    "| --- | --- | ---: | ---: |",
    ...report.chapter_stats.map((c) => `| ${c.chapter} | ${c.pages} | ${c.sections} | ${c.cards} |`),
    "",
    "## 自动校验提示",
    "",
    ...(report.warnings.length ? report.warnings.map((w) => `- ${w}`) : ["- 无：未发现缺节、空节或正文为空的知识点。"]),
    "",
    "> 说明：本报告只记录结构与计数。教材原文、派生正文与拆分 PDF 保存在本地 `教材/` 目录并被 `.gitignore` 排除，不会进入 GitHub。上线前需由本人登录后抽查若干章节，医学结论以原书与导师意见为准。",
    "",
  ].join("\n");
  fs.mkdirSync(path.join(ROOT, "docs"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "docs", "textbook-audit.md"), md, "utf8");

  console.log(`教材整理完成：${counts.parts} 部 / ${counts.chapters} 章 / ${counts.sections} 节 / ${counts.cards} 张知识卡（${counts.groups} 个分组）`);
  console.log(`派生数据：教材/derived/textbook.json（${(fs.statSync(path.join(DERIVED_DIR, "textbook.json")).size / 1024 / 1024).toFixed(2)} MB）`);
  if (report.warnings.length) {
    console.log(`校验提示 ${report.warnings.length} 条：`);
    for (const w of report.warnings.slice(0, 30)) console.log("  -", w);
  } else {
    console.log("未发现结构或空卡警告。");
  }
}

main();
