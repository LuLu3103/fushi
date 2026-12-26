/**
 * 教材正文的保守分段合并（纯函数，不读取文件，也不依赖教材数据）。
 *
 * MinerU 会把同一句话切成相邻的 text block，常见于分栏、跨页或行分组处。
 * 只合并同时满足以下条件的相邻块：
 *   1. 两块都是普通正文 text block（标题、列表、表格、公式、图注等不参与）；
 *   2. 前一块没有以句末标点（含其后的闭合引号/括号、脚注星号）结束；
 *   3. 前一块不像独立标题或列表项，后一块也不是受保护的结构块；
 *   4. 往后看最多 3 个普通正文块内能找到句末标点（避免把整张表/整列名单粘起来）。
 * 判不准时保持原来的分段，不推测。
 */

const MAX_LOOKAHEAD = 3;

// 句末标点后允许跟闭合引号、括号、脚注星号等；`。*`、`。”` 也算已完结。
const SENTENCE_BOUNDARY_AT_END = /(?:[。！？!?；;：:…]|\.)[”’"'」』）)\]】》*†‡#\s]*$/u;

const INNER_SENTENCE_MARK = /[。！？!?；;：:]/u;

// 阶段行（如 "I 期 T1a N0 M0"、"ⅣA（...）"、"IB期：..."）。
const STAGE_ROW_START = /^(?:0|[ⅠⅡⅢⅣ]|I{1,3}V?|V?I{1,3})\s*[A-C]?\s*(?:期|[：:（(])/u;

const ENUMERATED_START =
  /^(?:[（(]\s*(?:[一二三四五六七八九十百]+|\d{1,2})\s*[）)]|[一二三四五六七八九十百]+\s*[、，,．.]|\d{1,2}\s*(?:[.．、](?!\d)|[）)])|[①-⑳]|[-*+•]\s+)/u;

const CAPTION_START = /^(?:附?表|续表|图|视频)\s*[\d一二三四五六七八九十]/u;

// 下一块以这些结构开头时不并入上一段。
const PROTECTED_STARTS = [
  /^#{1,6}\s/u,
  /^\*\*/u,
  /^[-*+•]\s/u,
  /^>\s?/u,
  /^\|/u,
  /^\$\$/u,
  /^```/u,
  CAPTION_START,
  /^[（(]\s*(?:[一二三四五六七八九十百]+|\d{1,2})\s*[）)]/u,
  /^[一二三四五六七八九十百]+\s*[、，,．.]/u,
  /^\d{1,2}\s*(?:[.．、](?!\d)|[）)])/u,
  /^[①-⑳]/u,
  /^[A-Za-z]\s*[.、）)]\s+/u,
  /^[（(]\s*[A-Za-z]\s*[）)]/u,
  STAGE_ROW_START,
  /^(?:p?T(?:is|[0-4][a-z]?|x)|p?N(?:[0-3][a-z]?|x)|p?M(?:[01][a-z]?|x)|TNM)\b/u,
  /^(?:注|说明|备注)[：:]/u,
];

/** 文本是否以句末标点结束（会忽略其后的闭合引号、括号和脚注星号）。 */
export function endsWithSentenceBoundary(text) {
  return SENTENCE_BOUNDARY_AT_END.test(String(text).trimEnd());
}

/** 下一块是否以 Markdown 结构、标题、列表、阶段行等受保护的前缀开头。 */
export function startsProtectedBlock(text) {
  const s = String(text).trimStart();
  return PROTECTED_STARTS.some((pattern) => pattern.test(s));
}

/**
 * 是否像一个独立标题/列表标签，而不是一句被截断的正文。
 * 仅用于阻止合并，不会改写文本。
 */
export function looksLikeStandaloneHeading(text) {
  const s = String(text).trim();
  if (!s) return false;
  if (/^#{1,6}\s/u.test(s) || CAPTION_START.test(s) || STAGE_ROW_START.test(s)) return true;
  if (ENUMERATED_START.test(s)) {
    return s.length <= 40 && !INNER_SENTENCE_MARK.test(s) && !/[，,、]$/u.test(s);
  }
  return s.length <= 14 && !INNER_SENTENCE_MARK.test(s) && !/[，,、]$/u.test(s);
}

/** 是否是表格式数据（分期行、ICD-O 形态学编码），两侧都不参与合并。 */
export function looksLikeTableRow(text) {
  const s = String(text).trim();
  return STAGE_ROW_START.test(s) || /\b\d{4}\/\d\b/u.test(s);
}

/** 拼接同一句的左右两块：中文边界不加空格，英文单词边界保留一个空格。 */
export function joinContinuation(left, right) {
  const l = String(left).trimEnd();
  const r = String(right).trimStart();
  if (!l) return r;
  if (!r) return l;
  const asciiRight = /^[A-Za-z0-9]/u.test(r);
  if (/[A-Za-z0-9]$/u.test(l) && asciiRight) return `${l} ${r}`;
  // "(computed tomography," + "CT）" 这类英文逗号/括号后的续行需要空格。
  if (/[A-Za-z0-9][,;:.!?)\]}'"”’]$/u.test(l) && asciiRight) return `${l} ${r}`;
  return `${l}${r}`;
}

function isPlainBodyItem(item) {
  return item.type === "text" && item.kind !== "subheading";
}

function continuationRunEndsSentence(items, nextIndex) {
  for (let j = nextIndex, scanned = 0; j < items.length && scanned < MAX_LOOKAHEAD; j += 1, scanned += 1) {
    const item = items[j];
    if (!isPlainBodyItem(item)) return false;
    if (endsWithSentenceBoundary(item.text)) return true;
    if (
      j > nextIndex &&
      (startsProtectedBlock(item.text) ||
        looksLikeStandaloneHeading(item.text) ||
        looksLikeTableRow(item.text))
    ) {
      return false;
    }
  }
  return false;
}

function canMergeWithNext(items, index) {
  const prev = items[index];
  const next = items[index + 1];
  if (!prev || !next) return false;
  if (!isPlainBodyItem(prev) || !isPlainBodyItem(next)) return false;
  if (endsWithSentenceBoundary(prev.text)) return false;
  if (looksLikeStandaloneHeading(prev.text)) return false;
  if (looksLikeTableRow(prev.text) || looksLikeTableRow(next.text)) return false;
  // "IL-" + "12、IL-15..." 这类英文缩写被切断时，数字开头的后半截不是新列表。
  const continuesToken =
    /[A-Za-z0-9][-‐‑–—/]$/u.test(prev.text.trimEnd()) && /^[A-Za-z0-9]/u.test(next.text.trimStart());
  if (!continuesToken && (startsProtectedBlock(next.text) || looksLikeStandaloneHeading(next.text))) return false;
  return continuationRunEndsSentence(items, index + 1);
}

/**
 * 合并普通正文块，其余块原样保留，用 `\n\n` 输出。
 * 输入项：`{ text, type, kind? }`，其中普通 MinerU 正文块的 type 为 "text"。
 */
export function mergeParagraphBlocks(items) {
  const normalized = [];
  for (const item of items || []) {
    const text = String(item?.text ?? "").trim();
    if (text) normalized.push({ ...item, text });
  }

  for (let i = 0; i < normalized.length - 1; ) {
    if (!canMergeWithNext(normalized, i)) {
      i += 1;
      continue;
    }
    normalized[i].text = joinContinuation(normalized[i].text, normalized[i + 1].text);
    normalized.splice(i + 1, 1);
    // 合并后的段落可能仍未完结：继续尝试与下一块拼接。
  }

  return normalized.map((item) => item.text).join("\n\n");
}
