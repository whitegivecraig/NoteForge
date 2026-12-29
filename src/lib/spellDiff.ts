// 拼写默写的逐字差异：把用户输入与标准答案对齐成「对 / 写错 / 多写 / 漏写」四类片段，
// 供单词本默写模式逐字高亮。归一化规则与 vocab.normalizeSpellingAnswer 保持一致
// （零宽字符、全角空格、弯引号、各种破折号、大小写、首尾标点都不算错），
// 这里内联一份是为了让本模块零运行时依赖，qa/pure.mjs 能直接用 Node 类型剥离跑。

export type SpellDiffKind = "ok" | "wrong" | "extra" | "missing";

export interface SpellDiffSegment {
  text: string;
  kind: SpellDiffKind;
}

export interface SpellingDiff {
  /** 归一化后完全一致。 */
  ok: boolean;
  distance: number;
  /** 用户输入逐字对齐：写错的标 wrong、多打的标 extra。 */
  typedSegments: SpellDiffSegment[];
  /** 标准答案逐字对齐：漏写 / 写错的位置标 missing。 */
  answerSegments: SpellDiffSegment[];
  /** 一句中文差异提示，直接展示在判题结果里。 */
  hint: string;
}

/** 与 vocab.normalizeSpellingAnswer 同规则：判题与差异显示用同一套归一化。 */
export function normalizeSpellInput(raw: string): string {
  const text =
    typeof raw === "string" ? raw : raw === null || raw === undefined ? "" : String(raw);
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[’‘‛`´]/g, "'")
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[“”]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[^\p{L}\p{N}]+$/u, "");
}

function mergeSegments(segments: SpellDiffSegment[]): SpellDiffSegment[] {
  const merged: SpellDiffSegment[] = [];
  for (const segment of segments) {
    const last = merged[merged.length - 1];
    if (last && last.kind === segment.kind) last.text += segment.text;
    else merged.push({ text: segment.text, kind: segment.kind });
  }
  return merged;
}

function charCount(segments: SpellDiffSegment[], kind: SpellDiffKind): number {
  return segments
    .filter((segment) => segment.kind === kind)
    .reduce((total, segment) => total + Array.from(segment.text).length, 0);
}

function describe(
  answerSegments: SpellDiffSegment[],
  typedSegments: SpellDiffSegment[],
  distance: number,
  typedEmpty: boolean,
): string {
  if (distance === 0) return "拼写正确";
  if (typedEmpty) return "还没输入，先按释义默写这个单词";

  const missing = charCount(answerSegments, "missing");
  const wrong = charCount(typedSegments, "wrong");
  const extra = charCount(typedSegments, "extra");
  const omitted = Math.max(0, missing - wrong);

  let first: { index: number; char: string } | null = null;
  let position = 0;
  for (const segment of answerSegments) {
    for (const char of Array.from(segment.text)) {
      if (!first && segment.kind !== "ok") first = { index: position, char };
      position += 1;
    }
  }

  const clauses: string[] = [];
  if (first) clauses.push(`第 ${first.index + 1} 个字母应为「${first.char}」`);
  if (omitted > 0) clauses.push(`还差 ${omitted} 个字母`);
  if (wrong > 0) clauses.push(`${wrong} 个字母写错`);
  if (extra > 0) clauses.push(`多写了 ${extra} 个字母`);
  if (clauses.length === 0) clauses.push(`与正确拼写相差 ${distance} 处`);
  return `${clauses.join("，")}（共 ${distance} 处不同）`;
}

/** Levenshtein 对齐 + 回溯，输出两侧可直接渲染的差异片段。 */
export function diffSpellingLetters(typed: string, expected: string): SpellingDiff {
  const a = Array.from(normalizeSpellInput(typed));
  const b = Array.from(normalizeSpellInput(expected));
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 0; i <= n; i += 1) dp[i][0] = i;
  for (let j = 0; j <= m; j += 1) dp[0][j] = j;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }

  const typedSegments: SpellDiffSegment[] = [];
  const answerSegments: SpellDiffSegment[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
      typedSegments.push({ text: a[i - 1], kind: "ok" });
      answerSegments.push({ text: b[j - 1], kind: "ok" });
      i -= 1;
      j -= 1;
      continue;
    }
    if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      typedSegments.push({ text: a[i - 1], kind: "wrong" });
      answerSegments.push({ text: b[j - 1], kind: "missing" });
      i -= 1;
      j -= 1;
      continue;
    }
    if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      typedSegments.push({ text: a[i - 1], kind: "extra" });
      i -= 1;
      continue;
    }
    answerSegments.push({ text: b[j - 1], kind: "missing" });
    j -= 1;
  }

  const mergedTyped = mergeSegments(typedSegments.reverse());
  const mergedAnswer = mergeSegments(answerSegments.reverse());
  const distance = dp[n][m];
  return {
    ok: distance === 0,
    distance,
    typedSegments: mergedTyped,
    answerSegments: mergedAnswer,
    hint: describe(mergedAnswer, mergedTyped, distance, n === 0),
  };
}
