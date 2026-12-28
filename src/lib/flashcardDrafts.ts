/**
 * SG-07 default drafts for turning excerpts / notes into flashcards.
 * The draft is only a starting point — the user edits front & back in a preview
 * dialog before saving (same pattern as the AI answer → flashcard flow).
 */
export interface FlashcardDraft {
  frontMd: string;
  backMd: string;
}

const CLIP_IMAGE_LINE = /^\s*!\[[^\]]*\]\(noteforge-clip:\/\/[^)]*\)\s*$/;
const OCR_PREFIX = /^>\s*图内文字（OCR）[：:]\s*/;

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Drops screenshot image lines and the OCR quote prefix so the card holds text only. */
export function cleanDraftBody(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => !CLIP_IMAGE_LINE.test(line))
    .map((line) => line.replace(OCR_PREFIX, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** First sentence of a passage (keeps its terminal punctuation), capped at `maxChars`. */
export function firstSentence(text: string, maxChars = 42): string {
  const compact = collapseWhitespace(text);
  if (!compact) return "";
  const match = /^(.+?[。！？!?；;])/.exec(compact);
  const candidate = (match ? match[1] : compact).trim();
  const chars = Array.from(candidate);
  if (chars.length <= maxChars) return candidate;
  return `${chars.slice(0, maxChars).join("").replace(/[，,、；;：:\s]+$/, "")}…`;
}

function truncateChars(value: string, maxChars: number): string {
  const chars = Array.from(value);
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}…` : value;
}

/** Excerpt → flashcard draft: front = first sentence, back = full excerpt text. */
export function draftFlashcardFromExcerpt(input: {
  title: string;
  pageNumber: number;
  contentText: string;
}): FlashcardDraft {
  const body = cleanDraftBody(input.contentText);
  const title = input.title.trim() || "摘录";
  if (!body) {
    return {
      frontMd: `${title} · 第 ${input.pageNumber} 页`,
      backMd: "",
    };
  }
  const front = firstSentence(body, 42) || truncateChars(collapseWhitespace(body), 42);
  return { frontMd: front, backMd: body };
}

/** Note → flashcard draft: front = note title, back = cleaned note body. */
export function draftFlashcardFromNote(note: { title: string; contentMd: string }): FlashcardDraft {
  const body = cleanDraftBody(note.contentMd);
  const title = note.title.trim();
  const front = title && title !== "未命名笔记" ? title : firstSentence(body, 42) || "（未命名笔记）";
  return { frontMd: front, backMd: body };
}

/** Flashcard back preview for a note card: keeps paragraphs but caps very long notes. */
export function clampDraftBack(value: string, maxChars = 4000): string {
  return truncateChars(value, maxChars);
}
