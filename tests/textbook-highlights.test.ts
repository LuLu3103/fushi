import { describe, expect, it } from "vitest";
import rehypeTextbookHighlights from "../src/lib/rehype-textbook-highlights";
import {
  findHighlightSpans,
  isHighlightsTableMissing,
  normalizeHighlightQuote,
  validateHighlightQuote,
} from "../src/lib/textbook-highlights";

type TestNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: TestNode[];
};
const text = (value: string): TestNode => ({ type: "text", value });
const el = (tagName: string, children: TestNode[] = [], properties: Record<string, unknown> = {}): TestNode => ({
  type: "element",
  tagName,
  properties,
  children,
});
const p = (...children: TestNode[]): TestNode => el("p", children);
const root = (...children: TestNode[]): TestNode => ({ type: "root", children });

function apply(tree: TestNode, highlights: Array<{ id: string; quote: string }>): TestNode {
  return (rehypeTextbookHighlights({ highlights }) as unknown as (input: TestNode) => TestNode)(tree);
}
function plain(tree: TestNode): string {
  if (tree.type === "text") return tree.value ?? "";
  return (tree.children ?? []).map(plain).join("");
}
function marks(tree: TestNode): Array<{ ids: string; text: string }> {
  const out: Array<{ ids: string; text: string }> = [];
  const visit = (node: TestNode) => {
    if (node.type === "element" && node.tagName === "mark") {
      out.push({ ids: String(node.properties?.["data-highlight-ids"] ?? ""), text: plain(node) });
      return;
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return out;
}
function find(tree: TestNode, tagName: string): TestNode | null {
  if (tree.type === "element" && tree.tagName === tagName) return tree;
  for (const child of tree.children ?? []) {
    const hit = find(child, tagName);
    if (hit) return hit;
  }
  return null;
}
function count(tree: TestNode, tagName: string): number {
  const self = tree.type === "element" && tree.tagName === tagName ? 1 : 0;
  return self + (tree.children ?? []).reduce((total, child) => total + count(child, tagName), 0);
}

describe("textbook highlight helpers", () => {
  it("normalizes whitespace and keeps case", () => {
    expect(normalizeHighlightQuote("  PD-L1   表达\n与预后\t ")).toBe("PD-L1 表达 与预后");
    expect(normalizeHighlightQuote("甲\u3000\u3000乙")).toBe("甲 乙");
    expect(normalizeHighlightQuote("  \n\t ")).toBe("");
  });

  it("validates 2-300 Unicode characters after normalization", () => {
    expect(validateHighlightQuote(" 甲 ")).toMatchObject({ ok: false, reason: "too-short" });
    expect(validateHighlightQuote("")).toMatchObject({ ok: false, reason: "empty" });
    expect(validateHighlightQuote("甲 乙")).toEqual({ ok: true, quote: "甲 乙" });
    expect(validateHighlightQuote("甲".repeat(300))).toMatchObject({ ok: true });
    expect(validateHighlightQuote("甲".repeat(301))).toMatchObject({ ok: false, reason: "too-long" });
    expect(validateHighlightQuote("😀".repeat(300))).toMatchObject({ ok: true });
    expect(validateHighlightQuote("😀".repeat(301))).toMatchObject({ ok: false, reason: "too-long" });
    expect(validateHighlightQuote("😀")).toMatchObject({ ok: false, reason: "too-short" });
  });

  it("maps normalized matches back to raw text ranges", () => {
    const raw = "前文 甲   乙\n丙 后文";
    const spans = findHighlightSpans(raw, [{ id: "h1", quote: "甲 乙 丙" }]);
    expect(spans).toEqual([{ start: raw.indexOf("甲"), end: raw.indexOf("丙") + 1, ids: ["h1"] }]);
    expect(raw.slice(spans[0].start, spans[0].end)).toBe("甲   乙\n丙");
    expect(findHighlightSpans("  abc  ", [{ id: "h1", quote: "  abc  " }])).toEqual([{ start: 2, end: 5, ids: ["h1"] }]);
  });

  it("returns every occurrence and merges overlapping spans with both ids", () => {
    const source = "PD-L1 与 PD-L1";
    const repeated = findHighlightSpans(source, [{ id: "h1", quote: "PD-L1" }]);
    expect(repeated).toHaveLength(2);
    expect(repeated.map((span) => source.slice(span.start, span.end))).toEqual(["PD-L1", "PD-L1"]);
    const overlap = findHighlightSpans("免疫检查点抑制剂", [
      { id: "a", quote: "免疫检查点" },
      { id: "b", quote: "检查点抑制剂" },
    ]);
    expect(overlap).toEqual([{ start: 0, end: 8, ids: ["a", "b"] }]);
    expect(findHighlightSpans("abc", [{ id: "a", quote: "   " }])).toEqual([]);
    expect(findHighlightSpans("abc", [{ id: "a", quote: "xyz" }])).toEqual([]);
  });

  it("detects missing table / schema cache errors only", () => {
    expect(isHighlightsTableMissing({ code: "42P01" })).toBe(true);
    expect(isHighlightsTableMissing({ code: "PGRST205" })).toBe(true);
    expect(isHighlightsTableMissing({ message: "Could not find the table public.textbook_highlights in the schema cache" })).toBe(true);
    expect(isHighlightsTableMissing({ message: "relation public.textbook_highlights does not exist" })).toBe(true);
    expect(isHighlightsTableMissing({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isHighlightsTableMissing(new Error("network error"))).toBe(false);
    expect(isHighlightsTableMissing(null)).toBe(false);
  });
});

describe("rehypeTextbookHighlights", () => {
  it("leaves the tree unchanged without highlights or matches", () => {
    const tree = root(p(text("原来的正文")));
    const snapshot = JSON.stringify(tree);
    expect(JSON.stringify(apply(tree, []))).toBe(snapshot);
    const noMatch = root(p(text("原来的正文")));
    expect(JSON.stringify(apply(noMatch, [{ id: "h1", quote: "不存在" }]))).toBe(snapshot);
  });

  it("wraps quotes across strong / em / link while keeping structure", () => {
    const tree = root(p(text("这是"), el("strong", [text("重点")]), text("，也是"), el("em", [text("考点")]), text("。")));
    apply(tree, [{ id: "h1", quote: "这是重点，也是考点" }]);
    expect(marks(tree)).toEqual([
      { ids: "h1", text: "这是" },
      { ids: "h1", text: "重点" },
      { ids: "h1", text: "，也是" },
      { ids: "h1", text: "考点" },
    ]);
    expect(plain(tree)).toBe("这是重点，也是考点。");
    expect(find(tree, "strong")).not.toBeNull();
    expect(find(tree, "em")).not.toBeNull();
    const link = root(p(text("参见"), el("a", [text("临床指南")], { href: "https://example.com" }), text("与共识")));
    apply(link, [{ id: "h1", quote: "参见临床指南与共识" }]);
    expect(marks(link).map((mark) => mark.text).join("")).toBe("参见临床指南与共识");
    expect(find(link, "a")?.properties?.href).toBe("https://example.com");
  });

  it("skips code/pre/katex and never joins text across them", () => {
    const tree = root(
      p(text("使用 "), el("code", [text("PD-L1")]), text(" 检测 PD-L1 表达")),
      el("pre", [el("code", [text("PD-L1")])]),
      p(text("公式 "), el("span", [text("E=mc^2")], { className: ["katex"] }), text(" 很重要")),
    );
    apply(tree, [
      { id: "h1", quote: "PD-L1" },
      { id: "h2", quote: "使用 检测" },
      { id: "h3", quote: "E=mc^2" },
      { id: "h4", quote: "公式 很重要" },
      { id: "h5", quote: "很重要" },
    ]);
    expect(marks(tree)).toEqual([
      { ids: "h1", text: "PD-L1" },
      { ids: "h5", text: "很重要" },
    ]);
    expect(count(find(tree, "code") as TestNode, "mark")).toBe(0);
    expect(find(tree, "span")?.children?.[0]?.value).toBe("E=mc^2");
  });

  it("does not match across blocks (paragraphs / table cells)", () => {
    const tree = root(
      p(text("甲乙")),
      p(text("丙丁")),
      el("table", [el("tbody", [el("tr", [el("td", [text("戊己")]), el("td", [text("庚辛")])])])]),
    );
    apply(tree, [
      { id: "cross-p", quote: "乙丙" },
      { id: "cross-td", quote: "己庚" },
      { id: "inside", quote: "甲" },
    ]);
    expect(marks(tree)).toEqual([{ ids: "inside", text: "甲" }]);
  });

  it("highlights repeated quotes and merges overlapping ids; matches normalized whitespace", () => {
    const repeated = root(p(text("PD-L1 与 PD-L1")));
    apply(repeated, [{ id: "h1", quote: "PD-L1" }]);
    expect(marks(repeated)).toHaveLength(2);
    const overlap = root(p(text("甲乙丙")));
    apply(overlap, [{ id: "h1", quote: "甲乙" }, { id: "h2", quote: "乙丙" }]);
    expect(marks(overlap)).toEqual([{ ids: "h1 h2", text: "甲乙丙" }]);
    const spaced = root(p(text("前文 甲   乙\n丙 后文")));
    apply(spaced, [{ id: "h1", quote: "甲 乙 丙" }]);
    expect(marks(spaced)).toEqual([{ ids: "h1", text: "甲   乙\n丙" }]);
    expect(plain(spaced)).toBe("前文 甲   乙\n丙 后文");
  });
});
