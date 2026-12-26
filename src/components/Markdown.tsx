"use client";

import { memo } from "react";
import type { PluggableList } from "unified";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeTextbookHighlights from "@/lib/rehype-textbook-highlights";
import type { TextbookHighlightRef } from "@/lib/textbook-highlights";
import { cn } from "./ui";

export type MarkdownProps = {
  children: string;
  className?: string;
  /**
   * 教材卡片正文的个人高亮（只存 quote，由 rehype 插件在渲染时包成 <mark>）。
   * 不传或为空时，remark/rehype 管线与旧调用完全一致，不会改动任何旧页面。
   */
  highlights?: readonly TextbookHighlightRef[];
};

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const BASE_REHYPE_PLUGINS = [rehypeKatex];

function Markdown({ children, className = "", highlights }: MarkdownProps) {
  const highlightList = (highlights ?? []).filter(
    (item) =>
      item &&
      typeof item.id === "string" &&
      typeof item.quote === "string" &&
      item.quote.trim().length > 0,
  );
  const rehypePlugins: PluggableList = [...BASE_REHYPE_PLUGINS];
  if (highlightList.length > 0) {
    rehypePlugins.push([rehypeTextbookHighlights, { highlights: highlightList }]);
  }

  return (
    <div className={cn("md-content", className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={rehypePlugins}
        components={{
          a: ({ href, children: linkChildren, ...props }) => (
            <a {...props} href={href} target="_blank" rel="noreferrer noopener">
              {linkChildren}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

export default memo(Markdown);
