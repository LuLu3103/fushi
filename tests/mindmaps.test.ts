import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { chapterMindMaps, getChapterMindMap, getMindMapChapterIds } from "../src/lib/mindmaps";

type OutlineNode = { type: string; title: string; page?: number };
type MindMapJson = {
  chapter_id: string;
  title: string;
  overview: string;
  branches: Array<{ label: string; children: string[] }>;
};

// 只依赖已入库的 content/：不读取 .gitignore 的“教材/”派生目录。
const MINDMAP_DIR = fileURLToPath(new URL("../content/mindmaps", import.meta.url));
const OUTLINE_FILE = fileURLToPath(new URL("../content/textbook-outline.json", import.meta.url));

const outlineChapters = (JSON.parse(readFileSync(OUTLINE_FILE, "utf8")) as OutlineNode[]).filter(
  (node) => node.type === "chapter",
);
const expectedIds = outlineChapters.map((_, index) => `ch-${String(index + 1).padStart(2, "0")}`);

function readMindMap(fileName: string): MindMapJson {
  return JSON.parse(readFileSync(join(MINDMAP_DIR, fileName), "utf8")) as MindMapJson;
}

function normalizeTitle(title: string): string {
  return title.replace(/\s+/g, "");
}

const rawMindMaps = expectedIds.map((id) => readMindMap(`${id}.json`));

describe("章节思维导图内容（content/mindmaps）", () => {
  it("每个教材章节都有且只有一个导图 JSON 文件", () => {
    const files = readdirSync(MINDMAP_DIR)
      .filter((name) => /^ch-\d{2}\.json$/.test(name))
      .sort();
    expect(outlineChapters).toHaveLength(21);
    expect(files).toEqual(expectedIds.map((id) => `${id}.json`));
  });

  it("文件名、chapter_id 与章节顺序一一对应", () => {
    rawMindMaps.forEach((mindMap, index) => {
      expect(mindMap.chapter_id).toBe(expectedIds[index]);
    });
    const ids = rawMindMaps.map((mindMap) => mindMap.chapter_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("标题与 content/textbook-outline.json 的章标题一致（忽略空白差异）", () => {
    rawMindMaps.forEach((mindMap, index) => {
      expect(normalizeTitle(mindMap.title)).toBe(normalizeTitle(outlineChapters[index].title));
    });
  });

  it("overview 非空，分支 4–6 个，每个分支要点 3–6 条且文本完整非空", () => {
    rawMindMaps.forEach((mindMap) => {
      expect(mindMap.chapter_id).toMatch(/^ch-\d{2}$/);
      expect(mindMap.overview.trim().length).toBeGreaterThan(0);
      expect(mindMap.branches.length).toBeGreaterThanOrEqual(4);
      expect(mindMap.branches.length).toBeLessThanOrEqual(6);
      const labels = mindMap.branches.map((branch) => branch.label.trim());
      expect(labels.every((label) => label.length > 0)).toBe(true);
      expect(new Set(labels).size).toBe(labels.length);
      mindMap.branches.forEach((branch) => {
        expect(branch.children.length).toBeGreaterThanOrEqual(3);
        expect(branch.children.length).toBeLessThanOrEqual(6);
        branch.children.forEach((point) => {
          expect(typeof point).toBe("string");
          expect(point.trim().length).toBeGreaterThan(0);
        });
      });
    });
  });
});

describe("思维导图静态映射（src/lib/mindmaps）", () => {
  it("按章节顺序导出 21 章，并提供可用的 chapter_id 查询", () => {
    expect(getMindMapChapterIds()).toEqual(expectedIds);
    expect(chapterMindMaps).toHaveLength(21);
    expectedIds.forEach((id, index) => {
      expect(getChapterMindMap(id)).toEqual(rawMindMaps[index]);
    });
  });

  it("未收录的章节返回 null，不抛错", () => {
    expect(getChapterMindMap("ch-00")).toBeNull();
    expect(getChapterMindMap("ch-99")).toBeNull();
    expect(getChapterMindMap("")).toBeNull();
    expect(getChapterMindMap(null)).toBeNull();
    expect(getChapterMindMap(undefined)).toBeNull();
  });
});
