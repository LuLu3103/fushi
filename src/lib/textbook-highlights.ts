/**
 * 教材卡片正文高亮：纯文本匹配、选区校验与表缺失识别。
 *
 * 数据库里只存归一化后的 quote（纯文本），不存偏移；渲染时由 rehype 插件在
 * 同一个“段/块”内按文档顺序拼接文本节点，再做同样的空白归一化后匹配。
 * 这样粗体、斜体、链接等 inline 元素只影响文本所在的节点，不影响匹配。
 */

export const HIGHLIGHT_QUOTE_MIN = 2;
export const HIGHLIGHT_QUOTE_MAX = 300;

/** 一条教材高亮记录（与 public.textbook_highlights 对应）。 */
export type TextbookHighlight = {
  id: string;
  user_id: string;
  card_id: string;
  quote: string;
  created_at: string;
};

/** 渲染高亮时只需要 id 与 quote。 */
export type TextbookHighlightRef = { id: string; quote: string };

/**
 * 视为“段/块边界”的标签。选区必须落在同一个块内；
 * rehype 插件也在这些元素前后断开文本 run，因此跨块不会误匹配。
 * DOM 校验与插件共用这一份列表，保证边界一致。
 */
export const HIGHLIGHT_BLOCK_TAGS = [
  "p",
  "li",
  "td",
  "th",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "dt",
  "dd",
  "figcaption",
  "caption",
  "section",
  "article",
  "aside",
  "div",
  "ul",
  "ol",
  "dl",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "figure",
] as const;

export const HIGHLIGHT_BLOCK_SELECTOR = HIGHLIGHT_BLOCK_TAGS.join(",");

/** 不参与高亮匹配的标签：代码、公式、原始 HTML 容器等。 */
export const HIGHLIGHT_SKIP_TAGS = [
  "code",
  "pre",
  "kbd",
  "samp",
  "script",
  "style",
  "textarea",
  "template",
  "noscript",
  "svg",
  "math",
  "annotation",
  "semantics",
] as const;

/** KaTeX 渲染结果的 class（rehype-katex 生成 .katex / .katex-display / .katex-error）。 */
export const HIGHLIGHT_SKIP_CLASS_NAMES = ["katex", "katex-display", "katex-error"] as const;

export const HIGHLIGHT_SKIP_SELECTOR = [
  ...HIGHLIGHT_SKIP_TAGS,
  ...HIGHLIGHT_SKIP_CLASS_NAMES.map((name) => `.${name}`),
].join(",");

export const HIGHLIGHT_ROOT_SELECTOR = "[data-highlight-root]";

export type NormalizedTextMap = {
  /** 折叠空白并去掉首尾空白后的文本。 */
  text: string;
  /** starts[i]：归一化文本第 i 个 UTF-16 单元在原文中的起始偏移。 */
  starts: number[];
  /** ends[i]：归一化文本第 i 个 UTF-16 单元在原文中的结束偏移（不含）。 */
  ends: number[];
};

/**
 * 把连续空白（空格、换行、制表、全角空格等）折叠为一个普通空格，并去掉首尾空白。
 * 同时返回每个归一化字符到原始字符串的区间映射，用于把匹配结果还原成原文范围。
 */
export function normalizeTextWithMap(raw: string): NormalizedTextMap {
  let text = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let pendingSpaceStart = -1;
  let pendingSpaceEnd = -1;

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (/\s/.test(char)) {
      if (text.length === 0) continue; // 丢掉前导空白
      if (pendingSpaceStart === -1) pendingSpaceStart = index;
      pendingSpaceEnd = index + 1;
      continue;
    }
    if (pendingSpaceStart !== -1) {
      text += " ";
      starts.push(pendingSpaceStart);
      ends.push(pendingSpaceEnd);
      pendingSpaceStart = -1;
      pendingSpaceEnd = -1;
    }
    text += char;
    starts.push(index);
    ends.push(index + 1);
  }

  return { text, starts, ends };
}

/** 将用户选中的文字归一化为存库/匹配用的 quote。 */
export function normalizeHighlightQuote(raw: string): string {
  return normalizeTextWithMap(raw).text;
}

export type HighlightQuoteCheck =
  | { ok: true; quote: string }
  | { ok: false; reason: "empty" | "too-short" | "too-long"; message: string };

/** 创建高亮时的校验（2–300 个 Unicode 字符，按字符而不是 UTF-16 单元计数）。 */
export function validateHighlightQuote(raw: string): HighlightQuoteCheck {
  const quote = normalizeHighlightQuote(raw);
  const length = Array.from(quote).length;
  if (length === 0) return { ok: false, reason: "empty", message: "没有可高亮的文字" };
  if (length < HIGHLIGHT_QUOTE_MIN) {
    return { ok: false, reason: "too-short", message: `请至少选择 ${HIGHLIGHT_QUOTE_MIN} 个字符` };
  }
  if (length > HIGHLIGHT_QUOTE_MAX) {
    return { ok: false, reason: "too-long", message: `一次最多高亮 ${HIGHLIGHT_QUOTE_MAX} 个字符，请缩短选区` };
  }
  return { ok: true, quote };
}

export type HighlightSpan = {
  /** 原始 run 文本中的起始偏移。 */
  start: number;
  /** 原始 run 文本中的结束偏移（不含）。 */
  end: number;
  /** 该区间命中的高亮 id（重叠时合并，按 highlights 入参顺序）。 */
  ids: string[];
};

/**
 * 在一个块内按文档顺序拼接好的原始文本里，找出所有 quote 的出现位置。
 * - 对 quote 与文本做相同的空白归一化；连续空白只算一个空格；
 * - 同一 quote 出现多次就全部返回（不存偏移，按文本全量匹配）；
 * - 不同高亮的区间重叠时合并为一个区间并保留多个 id。
 */
export function findHighlightSpans(text: string, highlights: readonly TextbookHighlightRef[]): HighlightSpan[] {
  if (!text || highlights.length === 0) return [];
  const normalized = normalizeTextWithMap(text);
  if (!normalized.text) return [];

  const candidates: Array<{ start: number; end: number; order: number; id: string }> = [];
  const seenIds = new Set<string>();

  highlights.forEach((highlight, order) => {
    if (!highlight || typeof highlight.id !== "string" || typeof highlight.quote !== "string") return;
    if (seenIds.has(highlight.id)) return;
    seenIds.add(highlight.id);
    const quote = normalizeHighlightQuote(highlight.quote);
    if (!quote) return;

    let from = 0;
    while (from <= normalized.text.length - quote.length) {
      const at = normalized.text.indexOf(quote, from);
      if (at === -1) break;
      const start = normalized.starts[at];
      const end = normalized.ends[at + quote.length - 1];
      if (end > start) candidates.push({ start, end, order, id: highlight.id });
      from = at + 1;
    }
  });

  candidates.sort((a, b) => a.start - b.start || a.end - b.end || a.order - b.order);

  const merged: HighlightSpan[] = [];
  for (const candidate of candidates) {
    const last = merged[merged.length - 1];
    if (last && candidate.start < last.end) {
      last.end = Math.max(last.end, candidate.end);
      if (!last.ids.includes(candidate.id)) last.ids.push(candidate.id);
    } else {
      merged.push({ start: candidate.start, end: candidate.end, ids: [candidate.id] });
    }
  }
  return merged;
}

/**
 * 识别“高亮表还没迁移 / PostgREST schema cache 还没刷新”的错误。
 * 常见 code：42P01（undefined_table）与 PGRST205（schema cache 中找不到表）。
 */
export function isHighlightsTableMissing(error: unknown): boolean {
  if (!error) return false;
  const record = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof record.code === "string" ? record.code : "";
  if (code === "42P01" || code === "PGRST205") return true;
  const text = [record.message, record.details, record.hint]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join(" ");
  if (!/textbook_highlights/i.test(text)) return false;
  return /(does not exist|not exist|schema cache|not find|could not find|undefined table|不存在)/i.test(text);
}

export type HighlightSelectionFailure = "empty" | "outside" | "cross-card" | "cross-block" | "excluded" | "too-short" | "too-long";

export type HighlightSelectionCheck =
  | { ok: true; cardId: string; quote: string }
  | { ok: false; reason: HighlightSelectionFailure; message: string; inCard: boolean };

/** 找到节点所属的卡片正文根节点（页面里是 [data-highlight-root="<cardId>"]）。 */
export function findHighlightRoot(node: Node | null | undefined): HTMLElement | null {
  if (!node) return null;
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return element ? (element.closest(HIGHLIGHT_ROOT_SELECTOR) as HTMLElement | null) : null;
}

function closestWithinRoot(node: Node, root: HTMLElement, selector: string): Element | null {
  let element: Element | null = node.nodeType === 1 ? (node as Element) : node.parentElement;
  while (element && element !== root) {
    if (element.matches(selector)) return element;
    element = element.parentElement;
  }
  return null;
}

function nearestHighlightBlock(node: Node, root: HTMLElement): HTMLElement {
  let element: Element | null = node.nodeType === 1 ? (node as Element) : node.parentElement;
  while (element && element !== root) {
    if (element.matches(HIGHLIGHT_BLOCK_SELECTOR)) return element as HTMLElement;
    element = element.parentElement;
  }
  return root;
}

const crossBlockMessage = "请在同一段内选择文字";
const excludedMessage = "公式与代码不支持高亮，请换一段文字";
const outsideMessage = "高亮仅支持同一张知识卡正文内的同一段文字";

/**
 * 校验一个 DOM Range 是否可用于卡片正文高亮。
 * 只有整个选区都落在同一张卡片的正文根节点内、同一段/块内、不含代码/公式，
 * 且归一化后为 2–300 字符时才返回 ok。title、卡片页脚、卡片外内容都不在根节点内，会被拒绝。
 */
export function checkHighlightSelection(range: Range | null | undefined): HighlightSelectionCheck {
  if (!range || range.collapsed) {
    return { ok: false, reason: "empty", message: "", inCard: false };
  }

  const startRoot = findHighlightRoot(range.startContainer);
  const endRoot = findHighlightRoot(range.endContainer);
  const inCard = Boolean(startRoot || endRoot);
  if (!startRoot || !endRoot) {
    return { ok: false, reason: "outside", message: outsideMessage, inCard };
  }
  if (startRoot !== endRoot) {
    return { ok: false, reason: "cross-card", message: outsideMessage, inCard: true };
  }

  const root = startRoot;
  if (
    closestWithinRoot(range.startContainer, root, HIGHLIGHT_SKIP_SELECTOR) ||
    closestWithinRoot(range.endContainer, root, HIGHLIGHT_SKIP_SELECTOR)
  ) {
    return { ok: false, reason: "excluded", message: excludedMessage, inCard: true };
  }

  const startBlock = nearestHighlightBlock(range.startContainer, root);
  const endBlock = nearestHighlightBlock(range.endContainer, root);
  if (startBlock !== endBlock) {
    return { ok: false, reason: "cross-block", message: crossBlockMessage, inCard: true };
  }

  // 起止都落在同一个最近的块里时，仍可能跨过它内部嵌套的块（例如 li 里嵌 p）。
  // 只要选区片段里出现块级标签或代码/公式元素，就按跨块 / 不支持处理。
  const fragment = range.cloneContents();
  if (fragment.querySelector(HIGHLIGHT_SKIP_SELECTOR)) {
    return { ok: false, reason: "excluded", message: excludedMessage, inCard: true };
  }
  if (fragment.querySelector(HIGHLIGHT_BLOCK_SELECTOR)) {
    return { ok: false, reason: "cross-block", message: crossBlockMessage, inCard: true };
  }

  const checked = validateHighlightQuote(range.toString());
  if (!checked.ok) {
    return { ok: false, reason: checked.reason, message: checked.message, inCard: true };
  }

  const cardId = root.getAttribute("data-highlight-root") || "";
  if (!cardId) {
    return { ok: false, reason: "outside", message: outsideMessage, inCard: false };
  }
  return { ok: true, cardId, quote: checked.quote };
}
