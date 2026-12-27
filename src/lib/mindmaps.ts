// 章节思维导图静态数据：由 content/mindmaps/ch-*.json 预生成。
// 浏览器端直接可用（不依赖 fs / 服务端接口），构建时随页面一起打包。

import ch01 from "../../content/mindmaps/ch-01.json";
import ch02 from "../../content/mindmaps/ch-02.json";
import ch03 from "../../content/mindmaps/ch-03.json";
import ch04 from "../../content/mindmaps/ch-04.json";
import ch05 from "../../content/mindmaps/ch-05.json";
import ch06 from "../../content/mindmaps/ch-06.json";
import ch07 from "../../content/mindmaps/ch-07.json";
import ch08 from "../../content/mindmaps/ch-08.json";
import ch09 from "../../content/mindmaps/ch-09.json";
import ch10 from "../../content/mindmaps/ch-10.json";
import ch11 from "../../content/mindmaps/ch-11.json";
import ch12 from "../../content/mindmaps/ch-12.json";
import ch13 from "../../content/mindmaps/ch-13.json";
import ch14 from "../../content/mindmaps/ch-14.json";
import ch15 from "../../content/mindmaps/ch-15.json";
import ch16 from "../../content/mindmaps/ch-16.json";
import ch17 from "../../content/mindmaps/ch-17.json";
import ch18 from "../../content/mindmaps/ch-18.json";
import ch19 from "../../content/mindmaps/ch-19.json";
import ch20 from "../../content/mindmaps/ch-20.json";
import ch21 from "../../content/mindmaps/ch-21.json";

export type MindMapBranch = {
  label: string;
  children: string[];
};

export type ChapterMindMapData = {
  chapter_id: string;
  title: string;
  overview: string;
  branches: MindMapBranch[];
};

/** 按章节顺序排列的全部思维导图。 */
export const chapterMindMaps: readonly ChapterMindMapData[] = [
  ch01,
  ch02,
  ch03,
  ch04,
  ch05,
  ch06,
  ch07,
  ch08,
  ch09,
  ch10,
  ch11,
  ch12,
  ch13,
  ch14,
  ch15,
  ch16,
  ch17,
  ch18,
  ch19,
  ch20,
  ch21,
];

const chapterMindMapsById: ReadonlyMap<string, ChapterMindMapData> = new Map(
  chapterMindMaps.map((mindMap) => [mindMap.chapter_id, mindMap]),
);

/** 按教材章节 id（如 ch-01）查找思维导图；没有收录时返回 null。 */
export function getChapterMindMap(chapterId: string | null | undefined): ChapterMindMapData | null {
  if (!chapterId) return null;
  return chapterMindMapsById.get(chapterId) ?? null;
}

/** 当前已收录思维导图的章节 id 列表（构建期/测试用）。 */
export function getMindMapChapterIds(): string[] {
  return chapterMindMaps.map((mindMap) => mindMap.chapter_id);
}
