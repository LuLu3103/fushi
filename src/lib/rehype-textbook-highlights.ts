import type { Element, ElementContent, Root, RootContent, Text } from "hast";
import {
  HIGHLIGHT_BLOCK_TAGS,
  HIGHLIGHT_SKIP_TAGS,
  findHighlightSpans,
  type TextbookHighlightRef,
} from "./textbook-highlights";

export type RehypeTextbookHighlightsOptions = {
  /** 当前卡片的高亮列表；为空时不改动语法树。 */
  highlights?: readonly TextbookHighlightRef[];
};

const BLOCK_TAGS = new Set<string>(HIGHLIGHT_BLOCK_TAGS);
const SKIP_TAGS = new Set<string>(HIGHLIGHT_SKIP_TAGS);

function classTokens(properties: unknown): string[] {
  const className = (properties as { className?: unknown } | null | undefined)?.className;
  if (Array.isArray(className)) return className.filter((value): value is string => typeof value === "string");
  if (typeof className === "string") return className.split(/\s+/).filter(Boolean);
  return [];
}

/** code/pre、KaTeX（.katex / .katex-display / .katex-error）、MathML 等不参与匹配。 */
function isSkippedElement(element: Element): boolean {
  if (SKIP_TAGS.has(element.tagName.toLowerCase())) return true;
  return classTokens(element.properties).some((token) => token === "katex" || token.startsWith("katex-"));
}

type TextEntry = { node: Text; parent: Root | Element };
type HastParent = Root | Element;
type HastChild = RootContent | ElementContent;

/**
 * rehype 插件：把卡片正文里出现的 quote 包成 <mark class="textbook-highlight" data-highlight-ids="...">。
 *
 * - 在“同一个块内”按文档顺序把文本节点拼成 run，再做归一化匹配：所以一条 quote
 *   可以跨 <strong>/<em>/<a> 等 inline 元素（它们的文本会落在多个相邻文本节点里）。
 * - 进入/离开块级元素、或遇到 code/pre/KaTeX 时断开 run：不会跨段落/跨单元格误匹配，
 *   也不会改动代码与公式。
 * - 不依赖 shot 偏移：同一卡片里相同文本多次出现会全部高亮（quote-only 方案的取舍）。
 */
export default function rehypeTextbookHighlights(options: RehypeTextbookHighlightsOptions = {}) {
  const highlights = (options.highlights ?? []).filter(
    (highlight) =>
      highlight &&
      typeof highlight.id === "string" &&
      typeof highlight.quote === "string" &&
      highlight.quote.trim().length > 0,
  );

  return (tree: Root): Root => {
    if (highlights.length === 0) return tree;

    const runs: TextEntry[][] = [];
    let current: TextEntry[] = [];
    const flush = () => {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
    };

    const visitChild = (node: HastChild, parent: HastParent) => {
      if (node.type === "text") {
        if (typeof node.value === "string" && node.value.length > 0) {
          current.push({ node, parent });
        }
        return;
      }
      if (node.type !== "element") return;
      if (isSkippedElement(node)) {
        // 代码/公式本身不参与匹配，同时把前后的文本隔开，避免拼出不真实的引用。
        flush();
        return;
      }
      const isBlock = BLOCK_TAGS.has(node.tagName.toLowerCase());
      if (isBlock) flush();
      for (const child of node.children) visitChild(child, node);
      if (isBlock) flush();
    };

    for (const child of tree.children) visitChild(child, tree);
    flush();

    if (runs.length === 0) return tree;

    const replacements = new Map<Text, ElementContent[]>();

    for (const run of runs) {
      const fullText = run.map((entry) => entry.node.value).join("");
      const spans = findHighlightSpans(fullText, highlights);
      if (spans.length === 0) continue;

      let offset = 0;
      for (const entry of run) {
        const text = entry.node.value;
        const nodeStart = offset;
        const nodeEnd = offset + text.length;
        offset = nodeEnd;

        const intersections = spans.filter((span) => span.start < nodeEnd && span.end > nodeStart);
        if (intersections.length === 0) continue;

        const pieces: ElementContent[] = [];
        let cursor = 0;
        for (const span of intersections) {
          const localStart = Math.max(cursor, span.start - nodeStart);
          const localEnd = Math.min(text.length, span.end - nodeStart);
          if (localEnd <= localStart) continue;
          if (localStart > cursor) pieces.push({ type: "text", value: text.slice(cursor, localStart) });
          const mark: Element = {
            type: "element",
            tagName: "mark",
            properties: {
              className: ["textbook-highlight"],
              "data-highlight-ids": span.ids.join(" "),
            },
            children: [{ type: "text", value: text.slice(localStart, localEnd) }],
          };
          pieces.push(mark);
          cursor = localEnd;
        }
        if (cursor < text.length) pieces.push({ type: "text", value: text.slice(cursor) });
        replacements.set(entry.node, pieces);
      }
    }

    if (replacements.size === 0) return tree;

    const rebuildElement = (element: Element) => {
      const next: ElementContent[] = [];
      for (const child of element.children) {
        if (child.type === "text" && replacements.has(child)) {
          next.push(...replacements.get(child)!);
          continue;
        }
        if (child.type === "element") rebuildElement(child);
        next.push(child);
      }
      element.children = next;
    };

    const nextRoot: RootContent[] = [];
    for (const child of tree.children) {
      if (child.type === "text" && replacements.has(child)) {
        nextRoot.push(...replacements.get(child)!);
        continue;
      }
      if (child.type === "element") rebuildElement(child);
      nextRoot.push(child);
    }
    tree.children = nextRoot;

    return tree;
  };
}
