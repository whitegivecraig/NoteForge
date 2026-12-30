import type { Ref } from "react";
import { ClipImage } from "../ClipImage";
import { RichText } from "../MathRichText";
import { hasTextSelection } from "./NoteEditForm";

type MarkdownBlock =
  | { type: "paragraph"; text: string }
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "list"; items: string[] }
  | { type: "ordered_list"; items: string[] }
  | { type: "checklist"; items: Array<{ checked: boolean; text: string; lineIndex: number }> }
  | { type: "blockquote"; text: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "hr" }
  | { type: "image"; alt: string; src: string }
  | { type: "code"; text: string };

const isFenceLine = (line: string) => /^\s*```/.test(line);
const isHeadingLine = (line: string) => /^#{1,3}\s+\S/.test(line);
const isChecklistLine = (line: string) => /^\s*[-*]\s+\[[ xX]\]\s+/.test(line);
const isListLine = (line: string) => /^\s*[-*]\s+\S/.test(line) && !isChecklistLine(line);
const isOrderedListLine = (line: string) => /^\s*\d+[.)]\s+\S/.test(line);
const isBlockquoteLine = (line: string) => /^\s*>\s?/.test(line);
const isHrLine = (line: string) => /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line);
const isImageLine = (line: string) => /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.test(line);
const isTableSeparatorLine = (line: string) =>
  /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
const splitTableRow = (line: string): string[] => {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
};

/** Lightweight block parser for note previews (no third-party Markdown parser). */
function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (isFenceLine(line)) {
      index += 1;
      const codeLines: string[] = [];
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", text: codeLines.join("\n") });
      continue;
    }

    if (isHrLine(line)) {
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    const imageMatch = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line);
    if (imageMatch) {
      blocks.push({ type: "image", alt: imageMatch[1].trim(), src: imageMatch[2].trim() });
      index += 1;
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      blocks.push({
        type: "heading",
        level: heading[1].length as 1 | 2 | 3,
        text: heading[2].replace(/\s+#+\s*$/, "").trim(),
      });
      index += 1;
      continue;
    }

    if (
      line.includes("|") &&
      index + 1 < lines.length &&
      isTableSeparatorLine(lines[index + 1])
    ) {
      const headers = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    if (isBlockquoteLine(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && isBlockquoteLine(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "blockquote", text: quoteLines.join("\n") });
      continue;
    }

    if (isChecklistLine(line)) {
      const items: Array<{ checked: boolean; text: string; lineIndex: number }> = [];
      while (index < lines.length) {
        const match = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(lines[index]);
        if (!match) break;
        items.push({
          checked: match[1].toLowerCase() === "x",
          text: match[2].trim(),
          lineIndex: index,
        });
        index += 1;
      }
      blocks.push({ type: "checklist", items });
      continue;
    }

    if (isOrderedListLine(line)) {
      const items: string[] = [];
      while (index < lines.length) {
        const item = /^\s*\d+[.)]\s+(.+)$/.exec(lines[index]);
        if (!item) break;
        items.push(item[1].trim());
        index += 1;
      }
      blocks.push({ type: "ordered_list", items });
      continue;
    }

    if (isListLine(line)) {
      const items: string[] = [];
      while (index < lines.length) {
        if (isChecklistLine(lines[index])) break;
        const item = /^\s*[-*]\s+(.+)$/.exec(lines[index]);
        if (!item) break;
        items.push(item[1].trim());
        index += 1;
      }
      blocks.push({ type: "list", items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !isFenceLine(lines[index]) &&
      !isHrLine(lines[index]) &&
      !isImageLine(lines[index]) &&
      !isHeadingLine(lines[index]) &&
      !isBlockquoteLine(lines[index]) &&
      !isChecklistLine(lines[index]) &&
      !isOrderedListLine(lines[index]) &&
      !isListLine(lines[index]) &&
      !(
        lines[index].includes("|") &&
        index + 1 < lines.length &&
        isTableSeparatorLine(lines[index + 1])
      )
    ) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    blocks.push({ type: "paragraph", text: paragraphLines.join("\n") });
  }

  return blocks;
}

/** Flips `- [ ]` ↔ `- [x]` on one source line; returns the input unchanged if it is not a task item. */
export function toggleChecklistLine(markdown: string, lineIndex: number): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const line = lines[lineIndex];
  if (line === undefined) return markdown;
  const match = /^(\s*[-*]\s+\[)([ xX])(\].*)$/.exec(line);
  if (!match) return markdown;
  lines[lineIndex] = `${match[1]}${match[2].toLowerCase() === "x" ? " " : "x"}${match[3]}`;
  return lines.join("\n");
}

// ---- preview-markdown-pure:start ----
/** Pure preview truncation, kept free of React/JSX so qa/pure.mjs can load and test it directly. */
export interface PreviewMarkdownResult {
  text: string;
  truncated: boolean;
}

interface PreviewCutRegion {
  start: number;
  end: number;
  /** Maximum forward extension from the raw cut before retreating to `start`. */
  maxExtend: number;
  kind: "block" | "inline" | "table";
}

const previewFenceLine = (line: string): boolean => /^\s*```/.test(line);
const previewTableSeparator = (line: string): boolean =>
  /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);

/** Collect spans (formulas, tables, wikilinks, clozes, images, code) that must never be cut in half. */
function previewCutRegions(text: string): PreviewCutRegion[] {
  const regions: PreviewCutRegion[] = [];
  const lines: Array<{ start: number; end: number; text: string }> = [];
  let offset = 0;
  for (const raw of text.split("\n")) {
    lines.push({ start: offset, end: offset + raw.length, text: raw });
    offset += raw.length + 1;
  }
  const lineAt = (pos: number) => {
    let lo = 0;
    let hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lines[mid].start <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lines[lo];
  };

  // Fenced code blocks carry raw text: never parse formulas/tables inside them.
  const fenceRanges: Array<{ start: number; end: number }> = [];
  let fenceStart = -1;
  for (const line of lines) {
    if (previewFenceLine(line.text)) {
      if (fenceStart < 0) fenceStart = line.start;
      else {
        fenceRanges.push({ start: fenceStart, end: line.end });
        fenceStart = -1;
      }
    }
  }
  if (fenceStart >= 0) fenceRanges.push({ start: fenceStart, end: text.length });
  const inFence = (pos: number) => fenceRanges.some((r) => r.start <= pos && pos < r.end);

  // Markdown table rows: cut only at line boundaries so no half-cell is emitted.
  for (let i = 0; i < lines.length - 1; i += 1) {
    if (!lines[i].text.includes("|") || !previewTableSeparator(lines[i + 1].text)) continue;
    let j = i;
    while (j < lines.length && lines[j].text.trim() && lines[j].text.includes("|")) {
      regions.push({ start: lines[j].start, end: lines[j].end, maxExtend: 160, kind: "table" });
      j += 1;
    }
    i = j - 1;
  }

  const openerRe = /\$\$|\\\[|\\\(|\[\[|!\[|==|\*\*|`|\$(?!\$)/g;
  let match: RegExpExecArray | null;
  while ((match = openerRe.exec(text)) !== null) {
    const start = match.index;
    if (inFence(start)) continue;
    let backslashes = 0;
    for (let k = start - 1; k >= 0 && text[k] === "\\"; k -= 1) backslashes += 1;
    if (backslashes % 2 === 1) continue; // escaped \$ / \[ / \(
    const token = match[0];
    const block = token === "$$" || token === "\\[" || token === "\\(";
    const line = lineAt(start);
    const closeToken =
      token === "$$" ? "$$" : token === "\\[" ? "\\]" : token === "\\(" ? "\\)"
        : token === "[[" ? "]]" : token === "==" ? "==" : token === "**" ? "**"
        : token === "`" ? "`" : token === "![" ? ")" : "$";
    const maxExtend = token === "$$" ? 360 : block ? 360 : token === "$" ? 100 : 120;
    const limit = block ? text.length : line.end;

    let close = -1;
    if (token === "![") {
      const bracket = text.indexOf("](", start + 2);
      if (bracket >= 0 && bracket + 2 <= limit) {
        const paren = text.indexOf(")", bracket + 2);
        if (paren >= 0 && paren + 1 <= limit) close = paren;
      }
    } else {
      let search = start + token.length;
      while (search + closeToken.length <= limit) {
        const found = text.indexOf(closeToken, search);
        if (found < 0 || found + closeToken.length > limit) break;
        let esc = 0;
        for (let k = found - 1; k >= start && text[k] === "\\"; k -= 1) esc += 1;
        if (esc % 2 === 0) {
          close = found;
          break;
        }
        search = found + 1;
      }
    }
    const end = close >= 0
      ? close + (token === "![" ? 1 : closeToken.length)
      : block ? text.length : line.end;
    regions.push({
      start,
      end,
      maxExtend: close >= 0 ? maxExtend : 0, // no closing delimiter → always retreat
      kind: block && token === "$$" ? "block" : "inline",
    });
    if (close >= 0) openerRe.lastIndex = end;
  }
  return regions;
}

/** Snap a raw cut to the nearest safe boundary: extend when within maxExtend, else retreat. */
function previewSafeCut(text: string, cut0: number, regions: PreviewCutRegion[]): number {
  let cut = Math.max(0, Math.min(cut0, text.length));
  for (let pass = 0; pass < 12; pass += 1) {
    let inner: PreviewCutRegion | null = null;
    for (const region of regions) {
      if (region.start < cut && cut < region.end) {
        if (
          !inner ||
          region.start > inner.start ||
          (region.start === inner.start && region.end < inner.end)
        ) {
          inner = region;
        }
      }
    }
    if (!inner) break;
    cut = inner.end - cut <= inner.maxExtend ? inner.end : inner.start;
  }
  return cut;
}

export function buildPreviewMarkdown(markdown: string, maxChars = 280): PreviewMarkdownResult {
  const normalized = markdown.replace(/\r\n?/g, "\n").trim();
  if (normalized.length <= maxChars) return { text: normalized, truncated: false };

  const regions = previewCutRegions(normalized);
  let cut = previewSafeCut(normalized, maxChars, regions);
  let body = normalized.slice(0, cut).trimEnd();
  if (!body) {
    // First line is one huge block (e.g. a long matrix): extend to the first
    // complete block end rather than returning an empty preview.
    const firstEnd = regions
      .map((region) => region.end)
      .filter((end) => end > 0 && end <= normalized.length)
      .sort((a, b) => a - b)[0];
    cut = firstEnd ?? Math.min(maxChars, normalized.length);
    body = normalized.slice(0, cut).trimEnd();
    if (!body) body = normalized.slice(0, Math.min(maxChars, normalized.length)).trimEnd();
  }

  // Keep fenced code renderable by closing an open fence.
  const fences = body.split("\n").filter(previewFenceLine).length;
  if (fences % 2 === 1) return { text: `${body}\n\`\`\`\n…`, truncated: true };
  // Put "…" on its own line after a table row or block formula so it never
  // becomes a table cell nor breaks KaTeX standalone display mode.
  const endsBlockLine = regions.some(
    (region) => (region.kind === "table" || region.kind === "block") && region.end === cut,
  );
  return { text: `${body}${endsBlockLine ? "\n" : ""}…`, truncated: true };
}

export function previewMarkdown(markdown: string, maxChars = 280): string {
  return buildPreviewMarkdown(markdown, maxChars).text;
}
// ---- preview-markdown-pure:end ----

export function MarkdownBody({
  markdown,
  onWikilinkClick,
  reciteMode,
  expanded = false,
  contentRef,
  onToggleChecklist,
  className,
}: {
  markdown: string;
  onWikilinkClick?: (target: string) => void;
  reciteMode?: boolean;
  expanded?: boolean;
  contentRef?: Ref<HTMLDivElement>;
  onToggleChecklist?: (lineIndex: number) => void;
  /** NF-066: lets non-card surfaces (AI 助教回答、PDF 文本页) reuse the block renderer with their own type scale. */
  className?: string;
}) {
  // NF-059: checklist rows are flip-able whenever the note is not being
  // recited, even before "展开全文" — a short note never gets that button, and
  // a clamped preview still maps rendered rows to their original line indices.
  const canToggleChecklist = Boolean(onToggleChecklist) && !reciteMode;
  // Keep the original line numbering when expanded so checklist toggles can map
  // a rendered checkbox straight back to its `- [ ]` source line.
  const blocks = parseMarkdownBlocks(
    expanded ? markdown.replace(/\r\n?/g, "\n") : buildPreviewMarkdown(markdown).text,
  );

  return (
    <div
      ref={contentRef}
      className={`${className ?? "mt-2 text-sm leading-relaxed text-ink-600"} ${
        expanded ? "" : "line-clamp-4 overflow-hidden"
      }`}
    >
      {blocks.map((block, index) => {
        if (block.type === "code") {
          return (
            <pre
              key={index}
              className="mt-1.5 first:mt-0 overflow-x-auto rounded-lg bg-ink-900/[0.06] px-2.5 py-1.5 font-mono text-meta leading-relaxed text-ink-700"
            >
              <code className="whitespace-pre">{block.text || " "}</code>
            </pre>
          );
        }
        if (block.type === "hr") {
          return <hr key={index} className="my-2.5 border-ink-900/10" />;
        }
        if (block.type === "image") {
          return (
            <div key={index} className="my-2 first:mt-0">
              <ClipImage src={block.src} alt={block.alt || "笔记图片"} />
            </div>
          );
        }
        if (block.type === "blockquote") {
          return (
            <blockquote
              key={index}
              className="mt-1.5 first:mt-0 border-l-2 border-amber-500/60 bg-amber-400/[0.06] py-1 pl-3 pr-2 text-ink-600 whitespace-pre-wrap break-words rounded-r-md"
            >
              <RichText
                text={block.text}
                onWikilinkClick={onWikilinkClick}
                reciteMode={reciteMode}
              />
            </blockquote>
          );
        }
        if (block.type === "table") {
          return (
            <div
              key={index}
              className="mt-2 first:mt-0 overflow-x-auto rounded-lg border border-ink-900/10"
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-ink-900/[0.04] text-ink-800">
                  <tr>
                    {block.headers.map((header, hIdx) => (
                      <th
                        key={hIdx}
                        className="border-b border-ink-900/10 px-2.5 py-1.5 font-semibold"
                      >
                        <RichText
                          text={header}
                          onWikilinkClick={onWikilinkClick}
                          reciteMode={reciteMode}
                        />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="border-b border-ink-900/[0.06] last:border-b-0">
                      {block.headers.map((_, cIdx) => (
                        <td key={cIdx} className="px-2.5 py-1.5 align-top text-ink-700">
                          <RichText
                            text={row[cIdx] ?? ""}
                            onWikilinkClick={onWikilinkClick}
                            reciteMode={reciteMode}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === "checklist") {
          const canToggle = canToggleChecklist && Boolean(onToggleChecklist);
          return (
            <ul key={index} className="mt-1.5 first:mt-0 space-y-1 pl-1">
              {block.items.map((item, itemIndex) => {
                const checkbox = (
                  <input
                    type="checkbox"
                    checked={item.checked}
                    readOnly={!canToggle}
                    aria-label={canToggle ? (item.checked ? "标记为未完成" : "标记为已完成") : item.checked ? "已完成" : "未完成"}
                    title={canToggle ? "点击切换完成状态" : undefined}
                    onClick={(event) => {
                      if (!canToggle || !onToggleChecklist) return;
                      event.stopPropagation();
                      onToggleChecklist(item.lineIndex);
                    }}
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-ink-900/25 accent-amber-600 ${
                      canToggle ? "cursor-pointer" : ""
                    }`}
                  />
                );
                const text = (
                  <span className={item.checked ? "line-through text-ink-400" : ""}>
                    <RichText
                      text={item.text}
                      onWikilinkClick={onWikilinkClick}
                      reciteMode={reciteMode}
                    />
                  </span>
                );
                if (!canToggle) {
                  return (
                    <li key={itemIndex} className="flex items-start gap-2 break-words">
                      {checkbox}
                      {text}
                    </li>
                  );
                }
                // NF-059: the whole task row (box + text) toggles completion
                // instead of the text click opening the note editor.
                return (
                  <li key={itemIndex} className="break-words">
                    <label
                      data-testid="note-checklist-row"
                      onClick={(event) => {
                        event.stopPropagation();
                        const target = event.target;
                        // Wikilinks inside the text keep their own click action;
                        // prevent the label from also flipping the checkbox.
                        if (target instanceof Element && target.closest("button, a")) {
                          event.preventDefault();
                          return;
                        }
                        if (hasTextSelection()) event.preventDefault();
                      }}
                      className="-mx-1.5 flex cursor-pointer items-start gap-2 rounded-lg px-1.5 py-0.5 transition hover:bg-amber-400/[0.12]"
                    >
                      {checkbox}
                      {text}
                    </label>
                  </li>
                );
              })}
            </ul>
          );
        }
        if (block.type === "ordered_list") {
          return (
            <ol
              key={index}
              className="mt-1.5 first:mt-0 list-decimal space-y-0.5 pl-5 marker:text-ink-400"
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} className="whitespace-pre-wrap break-words">
                  <RichText
                    text={item}
                    onWikilinkClick={onWikilinkClick}
                    reciteMode={reciteMode}
                  />
                </li>
              ))}
            </ol>
          );
        }
        if (block.type === "list") {
          return (
            <ul
              key={index}
              className="mt-1.5 first:mt-0 list-disc space-y-0.5 pl-5 marker:text-ink-400"
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} className="whitespace-pre-wrap break-words">
                  <RichText
                    text={item}
                    onWikilinkClick={onWikilinkClick}
                    reciteMode={reciteMode}
                  />
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === "heading") {
          const Heading = block.level === 1 ? "h1" : block.level === 2 ? "h2" : "h3";
          const headingClass =
            block.level === 1
              ? "text-lead font-bold text-ink-900"
              : block.level === 2
                ? "text-body font-bold text-ink-900"
                : "text-label font-semibold text-ink-800";
          return (
            <Heading
              key={index}
              className={`mt-2 first:mt-0 whitespace-pre-wrap break-words leading-snug ${headingClass}`}
            >
              <RichText
                text={block.text}
                onWikilinkClick={onWikilinkClick}
                reciteMode={reciteMode}
              />
            </Heading>
          );
        }
        return (
          <p
            key={index}
            className="mt-1.5 first:mt-0 whitespace-pre-wrap break-words"
          >
            <RichText
              text={block.text}
              onWikilinkClick={onWikilinkClick}
              reciteMode={reciteMode}
            />
          </p>
        );
      })}
    </div>
  );
}

