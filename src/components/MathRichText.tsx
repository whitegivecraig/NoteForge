import katex from "katex";
import { parseDocWikilink } from "../lib/harness";
import { useEffect, useState } from "react";

// ---- richtext-unescape-pure:start ----
/**
 * CommonMark backslash escaping for plain text tokens only. Never run this on
 * math expressions or inline code: there backslashes are LaTeX commands
 * (`\frac`, `\tfrac`, `\\`) or literal characters that must stay intact.
 * Examples: `\_\_①\_\_` -> `__①__`, `\$100` -> `$100`, `\*` -> `*`, `\#` -> `#`, `\|` -> `|`.
 */
export function unescapeMarkdownInline(text: string): string {
  return text.replace(/\\([\\`*_{}[\]()#+\-.!|~$])/g, "$1");
}

/**
 * Inline tokenizer. `(?<!\\)` on `$` prevents an escaped `\$` (e.g. `\$100`)
 * from opening an inline formula; `\\.` absorbs escaped punctuation before
 * bold/wikilink markers can consume the second character of an escape pair.
 */
export const RICH_TEXT_INLINE_TOKENS =
  /((?<!\\)\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$[^$\n]+?\$|`[^`\n]+`|\\.|(?<!\\)\*\*[^\n]+?\*\*|==[^=\n]+==|⟦[^⟧\n]+⟧|\[\[[^\]\n]+\]\])/g;
// ---- richtext-unescape-pure:end ----

function renderKatex(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
      output: "html",
    });
  } catch {
    // Escape before it is injected through dangerouslySetInnerHTML: raw note text must
    // never be interpreted as HTML.
    const escaped = expr
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
    return `<span class="nf-katex-fallback">${escaped}</span>`;
  }
}

/**
 * Renders lightweight Markdown inline syntax + KaTeX ($...$ / $$...$$ /
 * \[...\] / \(...\)), ==cloze==, [[wikilinks]] and FTS5 ⟦highlight⟧ markers.
 */
export function RichText({
  text,
  onWikilinkClick,
  reciteMode = false,
}: {
  text: string;
  onWikilinkClick?: (target: string) => void;
  reciteMode?: boolean;
}) {
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setRevealed(new Set());
  }, [reciteMode, text]);

  const renderInline = (value: string, keyPrefix: string) => {
    const tokens = value.split(RICH_TEXT_INLINE_TOKENS).filter((token) => token.length > 0);

    return tokens.map((token, index) => {
      const key = `${keyPrefix}-${index}`;
      // NF-066: LLM answers usually delimit math with \[...\] / \(...\) instead of
      // $$...$$ / $...$. Render them with KaTeX as well so AI math is readable.
      if (token.startsWith("\\[") && token.endsWith("\\]") && token.length > 4) {
        const html = renderKatex(token.slice(2, -2), true);
        return (
          <span
            key={key}
            className="my-1 block overflow-x-auto py-0.5 text-center"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      if (token.startsWith("\\(") && token.endsWith("\\)") && token.length > 4) {
        const html = renderKatex(token.slice(2, -2), false);
        return (
          <span
            key={key}
            className="mx-0.5 inline-block align-middle"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      if (token.startsWith("$$") && token.endsWith("$$") && token.length > 4) {
        // A standalone $$...$$ line stays a centered block formula (notes); when
        // it shares a line with other text (flashcard prompts, table cells) it
        // must render inline, otherwise it splits the sentence into huge blocks.
        const standalone = value.trim() === token;
        const html = renderKatex(token.slice(2, -2), standalone);
        if (standalone) {
          return (
            <span
              key={key}
              className="my-1 block overflow-x-auto py-0.5 text-center"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <span
            key={key}
            className="mx-0.5 inline-block align-middle"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      if (token.startsWith("$") && token.endsWith("$") && token.length > 2) {
        const html = renderKatex(token.slice(1, -1), false);
        return (
          <span
            key={key}
            className="mx-0.5 inline-block align-middle"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
        return (
          <code
            key={key}
            className="mx-0.5 rounded bg-ink-900/[0.07] px-1 py-0.5 font-mono text-[0.88em] text-ink-800"
          >
            {token.slice(1, -1)}
          </code>
        );
      }
      if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
        return (
          <strong key={key} className="font-semibold text-ink-900">
            {renderInline(token.slice(2, -2), key)}
          </strong>
        );
      }
      if (token.startsWith("==") && token.endsWith("==") && token.length > 4) {
        const inner = unescapeMarkdownInline(token.slice(2, -2));
        if (reciteMode && !revealed.has(key)) {
          return (
            <button
              key={key}
              type="button"
              onClick={() =>
                setRevealed((prev) => {
                  const next = new Set(prev);
                  next.add(key);
                  return next;
                })
              }
              title="点击揭晓答案"
              className="mx-0.5 inline-flex items-center rounded bg-ink-800 px-1.5 py-0.5 text-[0.9em] font-medium text-transparent select-none transition hover:bg-ink-700"
            >
              {inner}
            </button>
          );
        }
        return (
          <mark key={key} className="rounded bg-amber-400/40 px-0.5 text-ink-900">
            {inner}
          </mark>
        );
      }
      if (token.startsWith("⟦") && token.endsWith("⟧") && token.length > 2) {
        return (
          <mark key={key} className="rounded bg-amber-400/45 px-0.5 font-medium text-ink-900">
            {unescapeMarkdownInline(token.slice(1, -1))}
          </mark>
        );
      }
      if (token.startsWith("[[") && token.endsWith("]]") && token.length > 4) {
        const target = token.slice(2, -2);
        // Harness-written source links ([[doc:<id>#<page>|<label>]]) jump back to
        // the original PDF page and show their readable label, not the raw id.
        const docLink = parseDocWikilink(target);
        const label = docLink ? docLink.label : target;
        const hint = docLink ? `回到原题：${docLink.label}` : `直达「${target}」`;
        if (onWikilinkClick) {
          return (
            <button
              key={key}
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onWikilinkClick(target);
              }}
              title={hint}
              className="mx-0.5 inline-flex items-center rounded-md border border-ocean-500/25 bg-ocean-500/10 px-1.5 py-0.5 text-[0.85em] font-medium text-ocean-700 transition hover:bg-ocean-500/20"
            >
              {label}
            </button>
          );
        }
        return (
          <span
            key={key}
            className="mx-0.5 inline-flex items-center rounded-md border border-ink-200 bg-ink-50 px-1.5 py-0.5 text-[0.85em] font-medium text-ink-600"
          >
            {label}
          </span>
        );
      }
      return <span key={key}>{unescapeMarkdownInline(token)}</span>;
    });
  };

  return <>{renderInline(text, "inline")}</>;
}
