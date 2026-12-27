"use client";

import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { BookOpenText, ChevronDown, ChevronsDown, ChevronsUp, FileText, Network } from "lucide-react";
import { getChapterMindMap } from "@/lib/mindmaps";
import styles from "./ChapterMindMap.module.css";

export type ReaderView = "cards" | "mindmap";

/** 阅读区“知识卡 / 思维导图”视图切换（由 textbook/page.tsx 放进 reader-tools 旁）。 */
export function ReaderViewSwitch({
  value,
  onChange,
  disabled = false,
}: {
  value: ReaderView;
  onChange: (value: ReaderView) => void;
  disabled?: boolean;
}) {
  return (
    <div className={styles.viewSwitch} role="group" aria-label="阅读视图切换">
      <button
        type="button"
        className={`${styles.viewSwitchButton} ${value === "cards" ? styles.viewSwitchButtonActive : ""}`}
        aria-pressed={value === "cards"}
        onClick={() => onChange("cards")}
        disabled={disabled}
      >
        <FileText size={14} aria-hidden="true" className={styles.viewSwitchIcon} />
        知识卡
      </button>
      <button
        type="button"
        className={`${styles.viewSwitchButton} ${value === "mindmap" ? styles.viewSwitchButtonActive : ""}`}
        aria-pressed={value === "mindmap"}
        onClick={() => onChange("mindmap")}
        disabled={disabled}
      >
        <Network size={14} aria-hidden="true" className={styles.viewSwitchIcon} />
        思维导图
      </button>
    </div>
  );
}

type BranchTone = { color: string; soft: string; border: string; ink: string };

// 与站点明亮蓝白主题协调的 6 组分支色：蓝、青、琥珀、玫红、紫、天蓝。
const BRANCH_TONES: readonly BranchTone[] = [
  { color: "#2563eb", soft: "#eff6ff", border: "#bfdbfe", ink: "#1e3a8a" },
  { color: "#0f766e", soft: "#f0fdfa", border: "#99f6e4", ink: "#115e59" },
  { color: "#b45309", soft: "#fffbeb", border: "#fde68a", ink: "#92400e" },
  { color: "#e11d48", soft: "#fff1f2", border: "#fecdd3", ink: "#9f1239" },
  { color: "#7c3aed", soft: "#f5f3ff", border: "#ddd6fe", ink: "#5b21b6" },
  { color: "#0369a1", soft: "#f0f9ff", border: "#bae6fd", ink: "#075985" },
];

function branchToneStyle(index: number): CSSProperties {
  const tone = BRANCH_TONES[index % BRANCH_TONES.length];
  return {
    "--mm-color": tone.color,
    "--mm-soft": tone.soft,
    "--mm-border": tone.border,
    "--mm-ink": tone.ink,
  } as CSSProperties;
}

export type ChapterMindMapProps = {
  chapterId: string;
  chapterTitle?: string;
  /** 没有导图时，给用户一个直接回到知识卡的出口。 */
  onShowCards?: () => void;
};

/**
 * 章节思维导图（纯 React + CSS，无外部库/图片/字体）：
 * 中心主题 → 主干线 → 两列分支卡（窄屏一列）→ 彩色分支卡内要点。
 * 每个分支标题是带 aria-expanded 的按钮，支持键盘折叠/展开。
 */
export default function ChapterMindMap({ chapterId, chapterTitle, onShowCards }: ChapterMindMapProps) {
  const baseId = useId();
  const mindMap = getChapterMindMap(chapterId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set());

  // 切换到另一章时恢复默认展开（父级也用 key 重挂载，这里是额外保险）。
  useEffect(() => {
    setCollapsed(new Set());
  }, [chapterId]);

  const totalPoints = useMemo(
    () => (mindMap ? mindMap.branches.reduce((sum, branch) => sum + branch.children.length, 0) : 0),
    [mindMap],
  );

  if (!mindMap || mindMap.branches.length === 0) {
    return (
      <section className={styles.wrap} aria-label="本章思维导图">
        <div className={styles.empty} role="status">
          <BookOpenText size={22} aria-hidden="true" className={styles.emptyIcon} />
          <div>
            <h2 className={styles.emptyTitle}>本章暂未收录思维导图</h2>
            <p className={styles.emptyText}>
              {chapterTitle ? `《${chapterTitle}》` : "当前章节"}的思维导图还在整理中。可以切回“知识卡”，继续阅读本章正文、高亮与笔记。
            </p>
            {onShowCards ? (
              <button type="button" className={styles.emptyButton} onClick={onShowCards}>
                返回知识卡
              </button>
            ) : null}
          </div>
        </div>
      </section>
    );
  }

  const branches = mindMap.branches;
  // 桌面端两列、每列 rows 个分支（6 个分支即 3×2）；窄屏由 CSS 改为单列。
  const rows = Math.ceil(branches.length / 2);
  const allCollapsed = branches.length > 0 && collapsed.size >= branches.length;
  const headingId = `${baseId}-mindmap-title`;

  function toggleBranch(index: number) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function toggleAll() {
    setCollapsed((previous) => {
      if (previous.size >= branches.length) return new Set<number>();
      return new Set<number>(branches.map((_, index) => index));
    });
  }

  return (
    <section className={styles.wrap} aria-labelledby={headingId}>
      <div className={styles.head}>
        <div>
          <p className={styles.eyebrow}>CHAPTER MIND MAP</p>
          <h2 id={headingId} className={styles.headTitle}>
            本章思维导图
          </h2>
          <p className={styles.headSub}>
            {branches.length} 个主题 · {totalPoints} 个要点 · 点击分支标题折叠或展开；切换章节会自动换成对应导图。
          </p>
        </div>
        <button
          type="button"
          className={styles.expandAll}
          onClick={toggleAll}
          aria-label={allCollapsed ? "展开全部分支" : "折叠全部分支"}
        >
          {allCollapsed ? <ChevronsDown size={14} aria-hidden="true" /> : <ChevronsUp size={14} aria-hidden="true" />}
          {allCollapsed ? "全部展开" : "全部折叠"}
        </button>
      </div>

      <div className={styles.board}>
        <div className={styles.root}>
          <p className={styles.rootKicker}>本章主题</p>
          <h3 className={styles.rootTitle}>{mindMap.title}</h3>
          <p className={styles.rootOverview}>{mindMap.overview}</p>
        </div>
        <div className={styles.stem} aria-hidden="true" />

        <div className={styles.columns} style={{ "--mm-rows": rows } as CSSProperties}>
          {branches.map((branch, index) => {
            const isCollapsed = collapsed.has(index);
            const isTopRow = index % rows === 0;
            const isColumnLast = index === branches.length - 1 || (index + 1) % rows === 0;
            const bodyId = `${baseId}-branch-${index}`;
            return (
              <article
                key={`${chapterId}-${index}`}
                className={[
                  styles.branch,
                  isTopRow ? styles.branchTopRow : "",
                  isColumnLast ? styles.branchColumnLast : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={branchToneStyle(index)}
              >
                <h4 className={styles.branchHeading}>
                  <button
                    type="button"
                    className={`${styles.branchToggle} ${isCollapsed ? styles.branchToggleCollapsed : styles.branchToggleOpen}`}
                    aria-expanded={!isCollapsed}
                    aria-controls={bodyId}
                    onClick={() => toggleBranch(index)}
                  >
                    <span className={styles.branchIndex} aria-hidden="true">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className={styles.branchLabel}>{branch.label}</span>
                    <span className={styles.branchCount}>{branch.children.length} 要点</span>
                    <ChevronDown
                      size={16}
                      aria-hidden="true"
                      className={`${styles.chevron} ${isCollapsed ? "" : styles.chevronOpen}`}
                    />
                  </button>
                </h4>
                <div id={bodyId} className={styles.branchBody} hidden={isCollapsed}>
                  <ul className={styles.points}>
                    {branch.children.map((point, pointIndex) => (
                      <li key={pointIndex} className={styles.point}>
                        {point}
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
