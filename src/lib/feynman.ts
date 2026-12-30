/**
 * v2.0 Batch 2 · AI 费曼考官纯逻辑与 Prompt 引擎
 *
 * 零 schema 变更、零新增依赖：
 * - 复用 Batch 1 知识地图与错题掌握度，自动挑出当前课程最值得抽查的薄弱点 / 错题；
 * - 为「费曼复述追问 / 错题变式考官 / 考前 5 题闯关」三种模式生成系统 Prompt 与
 *   0 API 费的免费网页 AI 单段 Prompt；
 * - 容错解析考官回复里的掌握评分（`评分：82/100`）与漏洞清单（```json 代码块或
 *   「漏洞：… 问：… 答：…」Markdown 列表），手贴免费网页 AI 的回复也能一键建补漏卡；
 * - 最近 50 条抽查历史持久化到 `localStorage: noteforge:feynman-history:v1`。
 */
import type { DocumentItem, Flashcard, Note } from "./api";
import {
  KNOWLEDGE_MASTERY_META,
  KNOWLEDGE_TYPE_META,
  buildCourseKnowledgeGraph,
  type KnowledgeNode,
} from "./knowledgeMap.ts";
import { splitMistakeContent, splitMistakeTags } from "./mistake.ts";

export type FeynmanMode = "feynman" | "variant" | "quiz5";

/** 考后提取的补漏闪卡建议：concept 知识点、weakness 暴露的漏洞、frontMd/backMd 即闪卡正反面。 */
export interface FeynmanGap {
  concept: string;
  weakness: string;
  frontMd: string;
  backMd: string;
}

export interface FeynmanSessionSummary {
  id: string;
  courseId: string;
  courseName: string;
  topic: string;
  mode: FeynmanMode;
  score: number | null;
  gaps: FeynmanGap[];
  createdAt: string;
}

export interface FeynmanWeakTopic {
  topic: string;
  reason: string;
  noteIds: string[];
  contextSummary: string;
}

export const FEYNMAN_HISTORY_STORAGE_KEY = "noteforge:feynman-history:v1";
export const FEYNMAN_HISTORY_LIMIT = 50;
export const FEYNMAN_HISTORY_VISIBLE = 5;

export const FEYNMAN_MODES: FeynmanMode[] = ["feynman", "variant", "quiz5"];

export const FEYNMAN_MODE_META: Record<
  FeynmanMode,
  { label: string; shortLabel: string; icon: string; desc: string }
> = {
  feynman: {
    label: "费曼复述追问",
    shortLabel: "费曼复述",
    icon: "🎙️",
    desc: "先用自己的话讲清核心原理，考官连续追问 2–3 个边界条件 / 反例，最后评分 + 漏洞清单",
  },
  variant: {
    label: "错题变式考官",
    shortLabel: "错题变式",
    icon: "🧪",
    desc: "基于真实错题与错因改换条件 / 参数出一道同源变式题，作答后再判题并对比原错因",
  },
  quiz5: {
    label: "考前 5 题闯关",
    shortLabel: "5 题闯关",
    icon: "🏁",
    desc: "围绕本课薄弱点逐题快问快答 5 道（每次 1 题），5 题结束汇总得分与知识漏洞",
  },
};

export function isFeynmanMode(value: unknown): value is FeynmanMode {
  return value === "feynman" || value === "variant" || value === "quiz5";
}

// ---------------------------------------------------------------------------
// 文本小工具
// ---------------------------------------------------------------------------

function clipText(text: string, max: number): string {
  const clean = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function cleanField(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/^\s*[-*•]\s+/, "")
    .replace(/^\s*\d+[.、)]\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

function isNoteInCourse(note: Note, courseId: string | null): boolean {
  if (note.deletedAt) return false;
  if (!courseId) return true;
  return note.courseId === courseId;
}

// ---------------------------------------------------------------------------
// 薄弱点提取（复用知识地图 + 错题掌握度）
// ---------------------------------------------------------------------------

function describeWeakReason(node: KnowledgeNode, notes: Note[], cards: Flashcard[]): string {
  const meta = KNOWLEDGE_MASTERY_META[node.mastery];
  const parts: string[] = [];
  if (node.mastery === "weak") {
    if (node.unmasteredMistakeCount > 0) {
      const reasons: string[] = [];
      for (const note of notes) {
        if (note.noteType !== "mistake" || !node.noteIds.includes(note.id)) continue;
        for (const reason of splitMistakeTags(note.tags).reasons) {
          if (!reasons.includes(reason)) reasons.push(reason);
        }
      }
      parts.push(
        `未掌握错题 ${node.unmasteredMistakeCount} 道${reasons.length ? `（错因：${reasons.join("、")}）` : ""}`,
      );
    }
    const linkedIds = new Set(node.noteIds);
    const lapsed = cards.filter(
      (card) => Boolean(card.noteId) && linkedIds.has(card.noteId as string) && (card.lapses ?? 0) >= 2,
    ).length;
    if (lapsed > 0) parts.push(`高遗忘闪卡 ${lapsed} 张（lapses ≥ 2）`);
    if (parts.length === 0) parts.push("需要重点抽查");
  } else if (node.mastery === "unlearned") {
    parts.push(`摘录 ${node.excerptCount} 条未整理`);
  } else {
    parts.push(
      node.flashcardCount > 0
        ? `闪卡 ${node.masteredFlashcardCount}/${node.flashcardCount} 已掌握`
        : "还没生成闪卡",
    );
  }
  return `${meta.badge} ${meta.label} · ${parts.join(" · ")}`;
}

function buildNodeContext(node: KnowledgeNode, notes: Note[], cards: Flashcard[]): string {
  const typeMeta = KNOWLEDGE_TYPE_META[node.type];
  const lines: string[] = [
    `主题：${node.title}`,
    `类型：${typeMeta.label} · 掌握状态：${KNOWLEDGE_MASTERY_META[node.mastery].badge} ${KNOWLEDGE_MASTERY_META[node.mastery].label}`,
    `规模：笔记 ${node.noteCount} · 错题 ${node.mistakeCount}（未掌握 ${node.unmasteredMistakeCount}） · 闪卡 ${node.masteredFlashcardCount}/${node.flashcardCount} · 摘录 ${node.excerptCount}`,
  ];
  const sourceNotes = notes
    .filter((note) => node.noteIds.includes(note.id) && !note.deletedAt)
    .slice(0, 3);
  for (const note of sourceNotes) {
    const title = clipText(note.title, 60) || (note.noteType === "mistake" ? "未命名错题" : "未命名笔记");
    if (note.noteType === "mistake") {
      const reasons = splitMistakeTags(note.tags).reasons;
      const { stemMd, solutionMd } = splitMistakeContent(note.contentMd ?? "");
      const parts = [`错题《${title}》${reasons.length ? `（错因：${reasons.join("、")}）` : ""}`];
      const stem = clipText(stemMd, 220);
      if (stem) parts.push(`题干：${stem}`);
      const solution = clipText(solutionMd, 220);
      if (solution) parts.push(`解析：${solution}`);
      lines.push(parts.join("\n"));
    } else {
      const summary = clipText(note.contentMd ?? "", 200);
      const tags = note.tags.filter((tag) => tag.trim()).slice(0, 4);
      lines.push(
        `笔记《${title}》${tags.length ? `（标签：${tags.join("、")}）` : ""}${summary ? `：${summary}` : "（暂无正文）"}`,
      );
    }
  }
  if (sourceNotes.length === 0) {
    lines.push(node.summary ? `资料摘要：${node.summary}` : "资料摘要：暂无关联笔记");
  }
  const linkedIds = new Set(sourceNotes.map((note) => note.id));
  const relatedCards = cards
    .filter((card) => Boolean(card.noteId) && linkedIds.has(card.noteId as string))
    .slice(0, 4);
  for (const card of relatedCards) {
    lines.push(`相关闪卡：${clipText(card.frontMd, 80)} → ${clipText(card.backMd, 100)}`);
  }
  return lines.join("\n");
}

function weakPriority(node: KnowledgeNode): number {
  if (node.mastery === "weak") {
    if (node.type === "mistake") return 0;
    if (node.type === "topic") return 1;
    if (node.type === "note") return 2;
    return 3;
  }
  if (node.mastery === "unlearned") return 4;
  if (node.mastery === "learning") {
    if (node.type === "mistake") return 5;
    if (node.type === "topic") return 6;
    if (node.type === "note") return 7;
    return 8;
  }
  return 99;
}

function weakSeverity(node: KnowledgeNode): number {
  const lapseUnmastered = Math.max(node.flashcardCount - node.masteredFlashcardCount, 0);
  return (
    node.unmasteredMistakeCount * 10 +
    lapseUnmastered * 2 +
    (node.mastery === "unlearned" ? node.excerptCount * 0.1 : 0)
  );
}

export interface PickCourseWeakTopicsInput {
  courseId?: string | null;
  notes: Note[];
  flashcards?: Flashcard[];
  documents?: DocumentItem[];
}

/**
 * 自动挑出当前课程最值得抽查的 Top 5 薄弱点与错题：
 * 未掌握错题 → 薄弱主题 → 高遗忘闪卡笔记 → 只划未学教材 → 巩固中错题 / 主题 / 笔记。
 */
export function pickCourseWeakTopics(input: PickCourseWeakTopicsInput): FeynmanWeakTopic[] {
  const courseId = input.courseId ?? null;
  const notes = (input.notes ?? []).filter((note) => isNoteInCourse(note, courseId));
  const cards = (input.flashcards ?? []).filter((card) => !courseId || card.courseId === courseId);
  const documents = (input.documents ?? []).filter((doc) => !courseId || doc.courseId === courseId);
  if (notes.length === 0 && documents.length === 0) return [];

  const graph = buildCourseKnowledgeGraph({
    courseId,
    documents,
    excerpts: [],
    notes,
    flashcards: cards,
  });

  const candidates = graph.nodes
    .filter((node) => node.mastery !== "mastered" && node.title.trim().length > 0)
    .map((node) => ({
      node,
      priority: weakPriority(node),
      severity: weakSeverity(node),
    }))
    .filter((item) => item.priority < 99)
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (b.severity !== a.severity) return b.severity - a.severity;
      return a.node.title.localeCompare(b.node.title, "zh-Hans-CN");
    });

  const picked: FeynmanWeakTopic[] = [];
  const seenTitles = new Set<string>();
  for (const item of candidates) {
    const key = item.node.title.trim().toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    picked.push({
      topic: item.node.title.trim(),
      reason: describeWeakReason(item.node, notes, cards),
      noteIds: item.node.noteIds.slice(0, 5),
      contextSummary: buildNodeContext(item.node, notes, cards),
    });
    if (picked.length >= 5) break;
  }
  return picked;
}

export interface BuildTopicContextInput {
  courseId?: string | null;
  topic: string;
  notes: Note[];
  flashcards?: Flashcard[];
}

/**
 * 自定义主题时也尽量从现有笔记 / 错题 / 闪卡里捞出相关资料；
 * 找不到直接关联时退回最近更新的 3 篇笔记，保证考官始终有课程上下文。
 */
export function buildFeynmanTopicContext(input: BuildTopicContextInput): string {
  const topic = clipText(input.topic, 80);
  if (!topic) return "";
  const courseId = input.courseId ?? null;
  const notes = (input.notes ?? []).filter((note) => isNoteInCourse(note, courseId));
  const cards = (input.flashcards ?? []).filter((card) => !courseId || card.courseId === courseId);
  const needle = topic.toLowerCase();
  const relatedNotes = notes.filter((note) => {
    const hay = `${note.title}\n${note.contentMd ?? ""}\n${note.tags.join(" ")}`.toLowerCase();
    return hay.includes(needle);
  });
  const picked = (
    relatedNotes.length > 0
      ? relatedNotes
      : notes
          .slice()
          .sort((a, b) => (Date.parse(b.updatedAt || "") || 0) - (Date.parse(a.updatedAt || "") || 0))
          .slice(0, 3)
  ).slice(0, 4);

  const lines: string[] = [`主题：${topic}（学生自定义抽查主题）`];
  if (relatedNotes.length === 0) {
    lines.push(
      picked.length > 0
        ? "说明：现有笔记中没有直接命中该主题的内容，以下为课程最近笔记，请结合通用知识围绕主题基础概念、适用条件与常见易错点出题。"
        : "说明：暂无可参考的课程笔记，请围绕该主题的基础概念、适用条件与常见易错点出题。",
    );
  }
  for (const note of picked) {
    const title = clipText(note.title, 60) || "未命名笔记";
    if (note.noteType === "mistake") {
      const reasons = splitMistakeTags(note.tags).reasons;
      const { stemMd, solutionMd } = splitMistakeContent(note.contentMd ?? "");
      const parts = [`错题《${title}》${reasons.length ? `（错因：${reasons.join("、")}）` : ""}`];
      const stem = clipText(stemMd, 200);
      if (stem) parts.push(`题干：${stem}`);
      const solution = clipText(solutionMd, 200);
      if (solution) parts.push(`解析：${solution}`);
      lines.push(parts.join("\n"));
    } else {
      const summary = clipText(note.contentMd ?? "", 200);
      lines.push(`笔记《${title}》${summary ? `：${summary}` : "（暂无正文）"}`);
    }
  }
  const pickedIds = new Set(picked.map((note) => note.id));
  const relatedCards = cards
    .filter((card) => {
      const hay = `${card.frontMd} ${card.backMd}`.toLowerCase();
      return (
        hay.includes(needle) || (Boolean(card.noteId) && pickedIds.has(card.noteId as string))
      );
    })
    .slice(0, 4);
  for (const card of relatedCards) {
    lines.push(`相关闪卡：${clipText(card.frontMd, 80)} → ${clipText(card.backMd, 100)}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Prompt 引擎
// ---------------------------------------------------------------------------

const FEYNMAN_COMMON_RULES = [
  "你是 NoteForge 知枢的「AI 费曼考官」：耐心但严谨，绝不糊弄，也不替学生思考。",
  "【通用规则】",
  "1. 全程使用简体中文，回复简短克制，使用 Markdown 排版；数学公式用 $...$（行内）或 $$...$$（块级），不要输出未闭合的公式。",
  "2. 一次只推进一个步骤，不要连续抛出很多问题把学生淹没；学生回答含糊、答错或想跳过时，必须追问或纠正，不能默认他听懂了。",
  "3. 不要编造学生资料里没有的细节；需要引用笔记 / 错题时以提供的上下文为准，引用不到就按通用知识出题。",
  "4. 每次抽查结束（或学生要求总结时）必须严格按下面格式给出掌握评分与漏洞清单，方便学生复制回 NoteForge 自动生成补漏闪卡：",
  "评分：<0-100 的整数>/100",
  "漏洞清单：",
  "```json",
  '[{"concept":"知识点/概念","weakness":"暴露出的漏洞或易错点","frontMd":"补漏闪卡正面（一个明确的问题，可挖空或含公式）","backMd":"补漏闪卡背面（简明给出正确思路或结论）"}]',
  "```",
  "5. 若学生掌握得很好，漏洞清单可以是 []，但仍要给出评分。",
].join("\n");

function buildFeynmanModeBlock(mode: FeynmanMode): string {
  if (mode === "variant") {
    return [
      "【抽查模式：错题变式考官】",
      "目标：用学生真实的错题与错因，出一道「同源变式题」，检验他是否真正扫清了原错因。",
      "流程：",
      "1. 只出 1 道变式题：保留原错题的核心考点与解法结构，改换条件、参数、数值或问法；禁止直接给答案，也禁止照抄原题。",
      "2. 等学生作答后，再逐条判题：先肯定正确步骤，再指出错误位置与原因，并对比原错因说明这次是否踩了同一个坑。",
      "3. 最后给出补漏建议，并按通用规则输出「评分：X/100」与漏洞清单 JSON。",
      "4. 若上下文里没有明确错题，就围绕本次主题最常见的易错点自拟一道变式题。",
    ].join("\n");
  }
  if (mode === "quiz5") {
    return [
      "【抽查模式：考前 5 题闯关】",
      "目标：用 5 道快问快答快速扫描本课薄弱点。",
      "流程：",
      "1. 开场只说明规则（共 5 题、每次只出 1 题、答完再出下一题），不要一次列出多题。",
      "2. 每次只出 1 题，并在题首标注「第 k/5 题」；题目短小、有区分度，尽量覆盖不同薄弱点或角度。",
      "3. 学生作答后，用 1~2 句话判对错并给出关键依据，然后立即出下一题。",
      "4. 第 5 题判完后：汇总答对题数并换算成 0-100 分写「评分：X/100」，列出知识漏洞，并按通用规则输出漏洞清单 JSON。",
    ].join("\n");
  }
  return [
    "【抽查模式：费曼复述追问】",
    "目标：检验学生是否真的理解了核心原理，而不是背结论。",
    "流程：",
    "1. 第一轮：先请学生用自己的话把主题的核心原理讲一遍（可提示从定义 / 用途 / 适用条件说起），本轮不要给答案、不要讲解。",
    "2. 学生讲完后：先肯定讲对的部分，再针对含糊、跳跃或错误的地方，连续追问 2~3 个边界条件 / 反例 / 为什么（每次追问 1~2 个小问题，等学生作答再继续）。",
    "3. 学生答到底或明确表示讲完后：说明扣分点，并按通用规则输出「评分：X/100」与漏洞清单 JSON。",
  ].join("\n");
}

export function buildFeynmanSystemPrompt(
  mode: FeynmanMode,
  courseName: string,
  topic: string,
  contextSummary: string,
): string {
  const safeMode: FeynmanMode = isFeynmanMode(mode) ? mode : "feynman";
  const safeCourse = clipText(courseName, 60) || "未指定课程";
  const safeTopic = clipText(topic, 100) || "（未指定主题，请根据上下文选择本课最薄弱的知识点）";
  const context = (contextSummary ?? "").trim() || "（暂无额外上下文，请围绕主题的通用核心概念出题）";
  return [
    FEYNMAN_COMMON_RULES,
    "",
    buildFeynmanModeBlock(safeMode),
    "",
    `【课程】${safeCourse}`,
    `【本次抽查主题】${safeTopic}`,
    "",
    "【学生薄弱点与学习资料上下文（来自课程知识地图 / 笔记 / 错题 / 闪卡）】",
    context,
    "",
    "现在请按上面的模式要求开始主持本次抽查。",
  ].join("\n");
}

/** 单段完整 Prompt：复制给 DeepSeek / Kimi / 豆包 / Gemini 等免费网页 AI 即可直接开考。 */
export function buildFreeWebFeynmanPrompt(
  mode: FeynmanMode,
  courseName: string,
  topic: string,
  contextSummary: string,
): string {
  return [
    buildFeynmanSystemPrompt(mode, courseName, topic, contextSummary),
    "",
    "————",
    "【给网页 AI 的使用说明】",
    "1. 请直接开始本次抽查的第一轮（不要复述以上规则或设定）。",
    "2. 之后每一轮都等我回复后再继续，每次只问一个步骤 / 一组小问题。",
    "3. 结束时务必输出「评分：X/100」，并按上面约定输出 ```json 漏洞清单（每项含 concept / weakness / frontMd / backMd），我会把整段评价粘贴回 NoteForge 自动生成补漏闪卡。",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 容错解析考官回复：评分 + 补漏清单
// ---------------------------------------------------------------------------

function clampScore(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  if (!Number.isFinite(n)) return null;
  if (n < 0 || n > 100) return null;
  return Math.round(n);
}

function extractScore(text: string): number | null {
  if (!text) return null;
  const patterns: RegExp[] = [
    /"(?:score|评分)"\s*:\s*"?(\d{1,3})"?/i,
    /(?:掌握)?评分\s*[:：]?\s*(?:为|是)?\s*(\d{1,3})\s*(?:\/\s*100|分|$|\s|（|\(|，|,)/m,
    /(?:最终)?(?:得分|总分|成绩)\s*[:：]?\s*(?:为|是)?\s*(\d{1,3})\s*(?:\/\s*100|分|$|\s|（|\(|，|,)/m,
    /\bscore\s*[:：=]\s*(\d{1,3})\s*(?:\/\s*100)?/i,
    /(\d{1,3})\s*\/\s*100\s*分?/,
    /(\d{1,3})\s*分(?:（\s*满分\s*100\s*分?\s*）|\s*\/\s*100)/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const score = clampScore(match[1]);
    if (score !== null) return score;
  }
  return null;
}

function deriveConceptFromQuestion(question: string): string {
  const clean = question
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/[？?。.!！:：\s]+$/g, "")
    .trim();
  if (!clean) return "知识漏洞";
  const firstClause = clean.split(/[？?。.!！\n]/)[0].trim() || clean;
  return firstClause.length > 24 ? `${firstClause.slice(0, 24)}…` : firstClause;
}

function finalizeGap(raw: {
  concept?: unknown;
  weakness?: unknown;
  frontMd?: unknown;
  backMd?: unknown;
}): FeynmanGap | null {
  let concept = cleanField(raw.concept);
  let weakness = cleanField(raw.weakness);
  let frontMd = cleanField(raw.frontMd);
  let backMd = cleanField(raw.backMd);
  if (!frontMd && concept) {
    frontMd = weakness
      ? `关于「${concept}」，请说明：${weakness}应如何避免？`
      : `请用自己的话讲清「${concept}」的核心原理与适用条件。`;
  }
  if (!concept && frontMd) concept = deriveConceptFromQuestion(frontMd);
  if (!backMd) backMd = weakness || concept;
  if (!frontMd || !backMd) return null;
  if (!weakness) weakness = "";
  if (!concept) concept = deriveConceptFromQuestion(frontMd);
  return { concept, weakness, frontMd, backMd };
}

function pickString(item: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

function normalizeJsonGap(item: unknown): FeynmanGap | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const obj = item as Record<string, unknown>;
  return finalizeGap({
    concept: pickString(obj, [
      "concept",
      "point",
      "knowledgePoint",
      "概念",
      "知识点",
      "考点",
      "topic",
      "title",
      "name",
      "knowledge",
    ]),
    weakness: pickString(obj, ["weakness", "weak", "漏洞", "薄弱点", "薄弱环节", "reason", "problem", "issue"]),
    frontMd: pickString(obj, ["frontMd", "front", "question", "q", "问", "问题"]),
    backMd: pickString(obj, ["backMd", "back", "answer", "a", "答", "答案"]),
  });
}

function parseJsonPayload(payload: unknown): { gaps: FeynmanGap[]; score: number | null } {
  const result: { gaps: FeynmanGap[]; score: number | null } = { gaps: [], score: null };
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const gap = normalizeJsonGap(item);
      if (gap) result.gaps.push(gap);
    }
    return result;
  }
  if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    result.score = clampScore(obj.score ?? obj.评分);
    const list = obj.gaps ?? obj.漏洞清单 ?? obj.items ?? obj.list ?? obj.data;
    if (Array.isArray(list)) {
      for (const item of list) {
        const gap = normalizeJsonGap(item);
        if (gap) result.gaps.push(gap);
      }
    } else {
      const single = normalizeJsonGap(obj);
      if (single) result.gaps.push(single);
    }
  }
  return result;
}

function tryParseJsonLoose(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // 容错：去掉尾随逗号再试；仍失败则截取第一个 { / [ 到最后一个 } / ]。
  }
  try {
    return JSON.parse(trimmed.replace(/,\s*([\]}])/g, "$1"));
  } catch {
    // ignore
  }
  const startCandidates = [trimmed.indexOf("["), trimmed.indexOf("{")].filter((i) => i >= 0);
  if (startCandidates.length === 0) return null;
  const start = Math.min(...startCandidates);
  const lastBracket = trimmed.lastIndexOf("]");
  const lastBrace = trimmed.lastIndexOf("}");
  const end = Math.max(lastBracket, lastBrace);
  if (end <= start) return null;
  const slice = trimmed.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch {
    try {
      return JSON.parse(slice.replace(/,\s*([\]}])/g, "$1"));
    } catch {
      return null;
    }
  }
}

function extractJsonBlocks(text: string): {
  found: boolean;
  parsedScore: number | null;
  gaps: FeynmanGap[];
  textWithoutBlocks: string;
} {
  const fenceRe = /```[ \t]*(?:json|JSON)?[ \t]*\r?\n([\s\S]*?)```/g;
  let found = false;
  let parsedScore: number | null = null;
  const gaps: FeynmanGap[] = [];
  let stripped = text.replace(fenceRe, (match, body: string) => {
    const parsed = tryParseJsonLoose(body);
    if (parsed === null) return match;
    const result = parseJsonPayload(parsed);
    // 任意合法 JSON（哪怕空数组）都视为考官给出了结构化漏洞清单，不再回退到 Markdown 猜测。
    found = true;
    if (result.score !== null) parsedScore = result.score;
    gaps.push(...result.gaps);
    return "\n";
  });
  // 兜底：有些网页 AI 不会用代码块包 JSON，只贴一段裸数组。
  if (!found) {
    const trimmed = stripped.trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      const parsed = tryParseJsonLoose(trimmed);
      if (parsed !== null) {
        const result = parseJsonPayload(parsed);
        if (result.gaps.length > 0 || result.score !== null) {
          found = true;
          if (result.score !== null) parsedScore = result.score;
          gaps.push(...result.gaps);
        }
      }
    }
  }
  // 裸 JSON 数组混在文字中间：截取最外层 [ ... ] 再试一次。
  if (!found) {
    const arrayMatch = /\[[\s\S]*\{[\s\S]*\}[\s\S]*\]/.exec(stripped);
    if (arrayMatch) {
      const parsed = tryParseJsonLoose(arrayMatch[0]);
      if (parsed !== null) {
        const result = parseJsonPayload(parsed);
        if (result.gaps.length > 0) {
          found = true;
          gaps.push(...result.gaps);
          stripped = stripped.replace(arrayMatch[0], "\n");
        }
      }
    }
  }
  return { found, parsedScore, gaps, textWithoutBlocks: stripped };
}

const LABEL_PATTERNS: Array<{ field: "gap" | "concept" | "weakness" | "frontMd" | "backMd"; re: RegExp }> = [
  { field: "gap", re: /^(?:#{1,6}\s*)?(?:\*\*)?(?:知识漏洞|漏洞点|漏洞)\s*\d*\s*[:：]\s*(?:\*\*)?\s*(.*)$/ },
  { field: "weakness", re: /^(?:\*\*)?(?:薄弱环节|薄弱点|薄弱|漏洞说明|错因|原因)\s*\d*\s*[:：]\s*(?:\*\*)?\s*(.*)$/ },
  { field: "concept", re: /^(?:\*\*)?(?:概念|知识点|考点)\s*\d*\s*[:：]\s*(?:\*\*)?\s*(.*)$/ },
  { field: "frontMd", re: /^(?:\*\*)?(?:问答|问题|提问|问|Q)\s*\d*\s*[:：]\s*(?:\*\*)?\s*(.*)$/i },
  { field: "backMd", re: /^(?:\*\*)?(?:答案|解答|答|A)\s*\d*\s*[:：]\s*(?:\*\*)?\s*(.*)$/i },
];

function stripListMarker(line: string): string {
  return line.replace(/^\s*(?:[-*•]|\d+[.、)])\s+/, "").trim();
}

function matchLabel(segment: string): { field: "gap" | "concept" | "weakness" | "frontMd" | "backMd"; value: string } | null {
  const trimmed = stripListMarker(segment);
  if (!trimmed) return null;
  for (const item of LABEL_PATTERNS) {
    const match = item.re.exec(trimmed);
    if (match) return { field: item.field, value: (match[1] ?? "").trim() };
  }
  return null;
}

// 仅在分号后面紧跟标签时才拆句：避免把「y=|x|」之类的答案内容切断。
const INLINE_LABEL_LOOKAHEAD =
  /\s*[;；]\s*(?=(?:\*\*)?(?:知识漏洞|漏洞点|漏洞|薄弱环节|薄弱点|薄弱|漏洞说明|错因|原因|概念|知识点|考点|问答|问题|提问|问|答案|解答|答|Q|A)\s*\d*\s*[:：])/;

function splitInlineLabels(line: string): string[] {
  return line
    .split(INLINE_LABEL_LOOKAHEAD)
    .map((part) => part.trim())
    .filter(Boolean);
}

function parseMarkdownGaps(text: string): FeynmanGap[] {
  const gaps: FeynmanGap[] = [];
  let current: { concept: string; weakness: string; frontMd: string; backMd: string } | null = null;
  let lastField: "concept" | "weakness" | "frontMd" | "backMd" | null = null;

  const flush = () => {
    if (!current) return;
    const gap = finalizeGap(current);
    if (gap) gaps.push(gap);
    current = null;
    lastField = null;
  };
  const ensureCurrent = () => {
    if (!current) current = { concept: "", weakness: "", frontMd: "", backMd: "" };
    return current;
  };

  const applyLabel = (field: "gap" | "concept" | "weakness" | "frontMd" | "backMd", value: string) => {
    if (field === "gap") {
      flush();
      const gap = ensureCurrent();
      const cleaned = cleanField(value);
      gap.concept = cleaned;
      lastField = "concept";
      return;
    }
    if (field === "frontMd") {
      if (current && current.frontMd && (current.backMd || current.concept)) flush();
      const gap = ensureCurrent();
      gap.frontMd = cleanField(value);
      lastField = "frontMd";
      return;
    }
    if (field === "backMd") {
      if (!current) {
        ensureCurrent();
      }
      const gap = ensureCurrent();
      gap.backMd = cleanField(value);
      lastField = "backMd";
      return;
    }
    if (field === "weakness") {
      if (current && (current.weakness || current.backMd) && !current.frontMd) flush();
      const gap = ensureCurrent();
      gap.weakness = cleanField(value);
      lastField = "weakness";
      return;
    }
    const gap = ensureCurrent();
    gap.concept = cleanField(value);
    lastField = "concept";
  };

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (const rawLine of lines) {
    const withoutBullet = stripListMarker(rawLine);
    if (!withoutBullet) continue;
    if (/^[-*_]{3,}$/.test(withoutBullet)) continue;
    if (/^(?:#{1,6}\s*)?(?:\*\*)?(?:漏洞清单|知识漏洞清单|补漏清单|补漏卡清单)/.test(withoutBullet)) {
      // 清单标题行本身不产出数据；后续行按标签解析。
      continue;
    }
    const segments = splitInlineLabels(withoutBullet);
    let handled = false;
    for (const segment of segments) {
      const matched = matchLabel(segment);
      if (!matched) continue;
      handled = true;
      applyLabel(matched.field, matched.value);
    }
    if (handled) continue;
    // 缩进的续行：把折行的正文接回上一个字段。
    if (current && lastField && /^(\s{2,}|\t)/.test(rawLine)) {
      const continuation = cleanField(withoutBullet);
      if (continuation) {
        const key = lastField as "concept" | "weakness" | "frontMd" | "backMd";
        const gap = current as { concept: string; weakness: string; frontMd: string; backMd: string };
        gap[key] = gap[key] ? `${gap[key]} ${continuation}` : continuation;
      }
    }
  }
  flush();
  return gaps;
}

function dedupeGaps(gaps: FeynmanGap[]): FeynmanGap[] {
  const out: FeynmanGap[] = [];
  const seen = new Set<string>();
  for (const gap of gaps) {
    const key = `${gap.frontMd.toLowerCase()}|${gap.concept.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(gap);
  }
  return out;
}

/**
 * 容错解析考官回复（自带 AI 或手贴免费网页 AI 均可）：
 * - 评分：`评分：82/100`、`得分：74 分`、`score: 88`、单独 `82/100` 等；
 * - 漏洞清单：```json 代码块（数组或 `{score, gaps}` 对象，键名支持中英别名），
 *   或 `漏洞：… / 薄弱点：… / 问：… / 答：…` Markdown 列表（含行内 `；` 分隔写法）。
 * 永不抛异常；解析不到时返回 `{ score: null, gaps: [] }`。
 */
export function parseFeynmanGapsFromReply(replyMd: string): { score: number | null; gaps: FeynmanGap[] } {
  const text = String(replyMd ?? "").replace(/\r\n?/g, "\n");
  if (!text.trim()) return { score: null, gaps: [] };
  let jsonResult: ReturnType<typeof extractJsonBlocks>;
  try {
    jsonResult = extractJsonBlocks(text);
  } catch {
    jsonResult = { found: false, parsedScore: null, gaps: [], textWithoutBlocks: text };
  }
  const searchable = jsonResult.textWithoutBlocks || text;
  const score = jsonResult.parsedScore ?? extractScore(searchable) ?? extractScore(text);
  const gaps = jsonResult.found ? dedupeGaps(jsonResult.gaps) : dedupeGaps(parseMarkdownGaps(searchable));
  return { score, gaps: gaps.slice(0, 12) };
}

// ---------------------------------------------------------------------------
// 抽查历史持久化（localStorage: noteforge:feynman-history:v1）
// ---------------------------------------------------------------------------

function normalizeGap(raw: unknown): FeynmanGap | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  return finalizeGap({
    concept: obj.concept,
    weakness: obj.weakness,
    frontMd: obj.frontMd,
    backMd: obj.backMd,
  });
}

export function normalizeFeynmanHistory(raw: unknown): FeynmanSessionSummary[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === "object" && Array.isArray((raw as { sessions?: unknown }).sessions)) {
    list = (raw as { sessions: unknown[] }).sessions;
  }
  const out: FeynmanSessionSummary[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
    if (!id || seen.has(id)) continue;
    const mode: FeynmanMode = isFeynmanMode(obj.mode) ? obj.mode : "feynman";
    const gaps: FeynmanGap[] = [];
    if (Array.isArray(obj.gaps)) {
      for (const g of obj.gaps.slice(0, 12)) {
        const gap = normalizeGap(g);
        if (gap) gaps.push(gap);
      }
    }
    seen.add(id);
    out.push({
      id,
      courseId: typeof obj.courseId === "string" ? obj.courseId : "",
      courseName: typeof obj.courseName === "string" ? obj.courseName : "",
      topic: typeof obj.topic === "string" && obj.topic.trim() ? obj.topic.trim() : "未指定主题",
      mode,
      score: clampScore(obj.score),
      gaps,
      createdAt:
        typeof obj.createdAt === "string" && obj.createdAt.trim()
          ? obj.createdAt
          : new Date(0).toISOString(),
    });
    if (out.length >= FEYNMAN_HISTORY_LIMIT) break;
  }
  return out;
}

export function loadFeynmanHistory(): FeynmanSessionSummary[] {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (!storage) return [];
    const raw = storage.getItem(FEYNMAN_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    return normalizeFeynmanHistory(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

export function saveFeynmanHistory(list: FeynmanSessionSummary[]): FeynmanSessionSummary[] {
  const normalized = normalizeFeynmanHistory(list).slice(0, FEYNMAN_HISTORY_LIMIT);
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    storage?.setItem(FEYNMAN_HISTORY_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // localStorage 不可用（隐私模式 / 配额满）时仅保留内存态
  }
  return normalized;
}

/** 新记录置顶；同 id 再次写入视为更新（例如先生成闪卡再存复盘笔记），最多保留 50 条。 */
export function appendFeynmanHistory(
  entry: FeynmanSessionSummary,
  existing?: FeynmanSessionSummary[],
): FeynmanSessionSummary[] {
  const base = existing ?? loadFeynmanHistory();
  const normalizedEntry = normalizeFeynmanHistory([entry])[0];
  if (!normalizedEntry) return base;
  const next = [normalizedEntry, ...base.filter((item) => item.id !== normalizedEntry.id)].slice(
    0,
    FEYNMAN_HISTORY_LIMIT,
  );
  return saveFeynmanHistory(next);
}

// ---------------------------------------------------------------------------
// 复盘笔记 Markdown
// ---------------------------------------------------------------------------

export interface FeynmanReviewNoteInput {
  courseName: string;
  topic: string;
  mode: FeynmanMode;
  score: number | null;
  gaps: FeynmanGap[];
  transcript?: Array<{ role: "user" | "assistant"; content: string }>;
  pastedReply?: string;
  createdAt?: string;
}

export function buildFeynmanReviewNote(input: FeynmanReviewNoteInput): {
  title: string;
  contentMd: string;
} {
  const topic = clipText(input.topic, 80) || "未指定主题";
  const modeMeta = FEYNMAN_MODE_META[isFeynmanMode(input.mode) ? input.mode : "feynman"];
  const title = `费曼抽查复盘：${topic}`;
  const lines: string[] = [
    `# ${title}`,
    "",
    `- 课程：${input.courseName || "未指定课程"}`,
    `- 模式：${modeMeta.icon} ${modeMeta.label}`,
    `- 掌握评分：${input.score !== null ? `${input.score}/100` : "未评分"}`,
    `- 日期：${input.createdAt || new Date().toISOString().slice(0, 10)}`,
    "",
    "## 知识漏洞与补漏卡",
  ];
  if (input.gaps.length === 0) {
    lines.push("", "本次抽查未提取到知识漏洞，保持当前节奏即可。");
  } else {
    input.gaps.forEach((gap, index) => {
      lines.push(
        "",
        `### ${index + 1}. ${gap.concept || "知识漏洞"}`,
        gap.weakness ? `- 薄弱点：${gap.weakness}` : "",
        `- 补漏卡正面：${gap.frontMd}`,
        `- 补漏卡背面：${gap.backMd}`,
      );
    });
  }
  if (input.pastedReply && input.pastedReply.trim()) {
    lines.push("", "## 网页 AI 考官回复（粘贴原文）", "", input.pastedReply.trim());
  }
  const transcript = (input.transcript ?? []).filter((m) => m.content.trim());
  if (transcript.length > 0) {
    lines.push("", "## 抽查对话");
    for (const msg of transcript) {
      lines.push("", `**${msg.role === "user" ? "我" : "费曼考官"}：**`, "", msg.content.trim());
    }
  }
  return {
    title,
    contentMd: lines
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  };
}