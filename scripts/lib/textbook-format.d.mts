export interface TextbookFormatItem {
  text: string;
  type?: string;
  kind?: string;
}

export function endsWithSentenceBoundary(text: string): boolean;
export function startsProtectedBlock(text: string): boolean;
export function looksLikeStandaloneHeading(text: string): boolean;
export function looksLikeTableRow(text: string): boolean;
export function joinContinuation(left: string, right: string): string;
export function mergeParagraphBlocks(items: readonly TextbookFormatItem[]): string;
