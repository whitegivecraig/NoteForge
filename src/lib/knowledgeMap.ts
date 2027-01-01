/**
 * v2.0 Batch 1 · 课程知识地图纯算法引擎
 *
 * 只吃现有的四类数据（文档 / 摘录 / 笔记（含 [[wikilink]] 与标签）/ 错题与 FSRS 闪卡），
 * 零 schema 变更、零新增依赖，把「这一门课到底哪里没学、哪里没掌握」算成一张可渲染的图：
 *
 * - doc      教材 / 资料，主锚点。只有摘录、没有关联笔记与闪卡的教材 → ⚪ unlearned（只划未学）
 * - note     普通笔记
 * - mistake  错题笔记（noteType === "mistake"）
 * - topic    出现 ≥2 次的普通标签（排除 `错因：` 与 `vocab`）聚合成的主题集群
 *
 * 掌握度判定（四色）：
 * - 🔴 weak      未掌握错题（还没有闪卡 / 闪卡未进入 Review），或有关联闪卡 lapses ≥ 2
 * - 🟢 mastered  有关联闪卡且全部进入 Review（state === 2），且没有未掌握错题
 * - 🟡 learning  其余
 * - ⚪ unlearned 仅教材：有摘录但没有任何关联笔记 / 闪卡（只划未学）
 */
import type { DocumentItem, ExcerptItem, Flashcard, Note } from "./api";
import { mistakeMastery, mistakeReasonOf } from "./mistake.ts";

export type MasteryLevel = "mastered" | "learning" | "weak" | "unlearned";
export type KnowledgeNodeType = "doc" | "topic" | "note" | "mistake";
export type KnowledgeEdgeKind = "wikilink" | "doc-ref" | "tag" | "belongs";

export interface KnowledgeNode {
  id: string;
  type: KnowledgeNodeType;
  title: string;
  courseId: string;
  mastery: MasteryLevel;
  noteCount: number;
  mistakeCount: number;
  unmasteredMistakeCount: number;
  flashcardCount: number;
  masteredFlashcardCount: number;
  excerptCount: number;
  docId?: string;
  page?: number;
  tags: string[];
  noteIds: string[];
  summary: string;
}

export interface KnowledgeEdge {
  id: string;
  from: string;
  to: string;
  kind: KnowledgeEdgeKind;
  label?: string;
}

export interface KnowledgeGraph {
  nodes: KnowledgeNode[];
  edges: KnowledgeEdge[];
  stats: {
    total: number;
    mastered: number;
    learning: number;
    weak: number;
    unlearned: number;
    /** 非盲区占比 = (mastered + learning + weak) / total。只有「只划未学」会拉低它。 */
    coverageRate: number;
  };
}

/** Batch 2 费曼考官面板的共享契约；本批次先把结构化草稿塞进 AI 输入框。 */
export interface FeynmanSeed {
  courseId: string;
  topic: string;
  mode: "feynman" | "variant" | "quiz5";
  sourceNoteIds?: string[];
  contextSummary: string;
  nonce: number;
}

export interface KnowledgeLayoutNode {
  id: string;
  x: number;
  y: number;
  radius: number;
  layer: "hub" | "leaf";
}

export interface KnowledgeNodeFilter {
  mastery?: MasteryLevel | "all";
  query?: string;
}

export interface BuildKnowledgeGraphInput {
  /** null / 省略 = 全部课程。 */
  courseId?: string | null;
  documents?: DocumentItem[];
  /** 调用方按需（当前课程文档）预取的摘录。 */
  excerpts?: ExcerptItem[];
  notes: Note[];
  flashcards?: Flashcard[];
}

/** 展示顺序：先攻薄弱点 → 只划未学 → 巩固中 → 已掌握。 */
export const KNOWLEDGE_MASTERY_SEQUENCE: MasteryLevel[] = [
  "weak",
  "unlearned",
  "learning",
  "mastered",
];

export const KNOWLEDGE_MASTERY_META: Record<
  MasteryLevel,
  { label: string; badge: string; color: string; order: number }
> = {
  weak: { label: "薄弱点", badge: "🔴", color: "#dc2626", order: 0 },
  unlearned: { label: "只划未学", badge: "⚪", color: "#94a3b8", order: 1 },
  learning: { label: "巩固中", badge: "🟡", color: "#d97706", order: 2 },
  mastered: { label: "已掌握", badge: "🟢", color: "#16a34a", order: 3 },
};

export const KNOWLEDGE_TYPE_META: Record<
  KnowledgeNodeType,
  { label: string; icon: string; radius: number }
> = {
  doc: { label: "教材", icon: "📘", radius: 15 },
  topic: { label: "主题", icon: "🏷️", radius: 13 },
  note: { label: "笔记", icon: "📝", radius: 8 },
  mistake: { label: "错题", icon: "❗", radius: 9 },
};

/** `vocab` 标签属于单词本流水线，不参与主题聚合；`错因：` 是错题元数据，同理排除。 */
const VOCAB_TAG = "vocab";

const WIKILINK_RE = /\[\[([^[\]\n]+?)\]\]/g;
const DOC_REF_RE = /^doc:([^#\s]+)\s*(?:#\s*(\d+))?$/;

function isOrdinaryTag(tag: string): boolean {
  const trimmed = tag.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === VOCAB_TAG) return false;
  return mistakeReasonOf(trimmed) === null;
}

function summarizeMarkdown(markdown: string, max = 96): string {
  const text = (markdown ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/[#>*`_~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 解析 Markdown 里的双链：
 * - `[[笔记标题]]` / `[[笔记标题|显示名]]` → noteTitles
 * - `[[doc:<documentId>]]` / `[[doc:<documentId>#<page>]]` → docRefs
 * 其它协议（http / clip:// 等）一律忽略。
 */
export function extractWikilinks(markdown: string): {
  noteTitles: string[];
  docRefs: Array<{ docId: string; page?: number }>;
} {
  const noteTitles: string[] = [];
  const docRefs: Array<{ docId: string; page?: number }> = [];
  if (!markdown) return { noteTitles, docRefs };

  WIKILINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WIKILINK_RE.exec(markdown)) !== null) {
    const raw = (match[1] ?? "").trim();
    if (!raw) continue;
    const pipe = raw.indexOf("|");
    const target = (pipe >= 0 ? raw.slice(0, pipe) : raw).trim();
    if (!target) continue;
    if (/^doc:/i.test(target)) {
      const docMatch = DOC_REF_RE.exec(target);
      if (!docMatch) continue;
      const docId = docMatch[1].trim();
      if (!docId) continue;
      const pageRaw = docMatch[2];
      const page = pageRaw ? Number(pageRaw) : undefined;
      if (page !== undefined && (!Number.isFinite(page) || page <= 0)) continue;
      if (docRefs.some((ref) => ref.docId === docId && ref.page === page)) continue;
      docRefs.push(page === undefined ? { docId } : { docId, page });
      continue;
    }
    const title = target.replace(/\s+/g, " ").trim();
    if (title && !noteTitles.includes(title)) noteTitles.push(title);
  }
  return { noteTitles, docRefs };
}

function noteMastery(note: Note, linked: Flashcard[], allCards: Flashcard[]): MasteryLevel {
  const isMistake = note.noteType === "mistake";
  if (isMistake && mistakeMastery(note.id, allCards).state !== "mastered") return "weak";
  if (linked.some((card) => (card.lapses ?? 0) >= 2)) return "weak";
  if (linked.length > 0 && linked.every((card) => card.state === 2)) return "mastered";
  return "learning";
}

function childMastery(children: KnowledgeNode[]): MasteryLevel | null {
  if (children.length === 0) return null;
  if (children.some((child) => child.mastery === "weak")) return "weak";
  if (children.every((child) => child.mastery === "mastered")) return "mastered";
  return "learning";
}

function computeStats(nodes: KnowledgeNode[]): KnowledgeGraph["stats"] {
  let mastered = 0;
  let learning = 0;
  let weak = 0;
  let unlearned = 0;
  for (const node of nodes) {
    if (node.mastery === "mastered") mastered += 1;
    else if (node.mastery === "learning") learning += 1;
    else if (node.mastery === "weak") weak += 1;
    else unlearned += 1;
  }
  const total = nodes.length;
  return {
    total,
    mastered,
    learning,
    weak,
    unlearned,
    coverageRate: total === 0 ? 0 : (mastered + learning + weak) / total,
  };
}

/**
 * 聚合一门课（或全部课程）的知识网络。
 * 节点顺序固定为「教材 → 主题 → 笔记/错题」，方便调用方直接按顺序渲染。
 */
export function buildCourseKnowledgeGraph(input: BuildKnowledgeGraphInput): KnowledgeGraph {
  const courseId = input.courseId ?? null;
  const documents = (input.documents ?? []).filter(
    (doc) => !courseId || doc.courseId === courseId,
  );
  const notes = input.notes.filter((note) => !courseId || note.courseId === courseId);
  const cards = (input.flashcards ?? []).filter((card) => !courseId || card.courseId === courseId);
  const excerpts = input.excerpts ?? [];

  const cardsByNote = new Map<string, Flashcard[]>();
  for (const card of cards) {
    if (!card.noteId) continue;
    const list = cardsByNote.get(card.noteId);
    if (list) list.push(card);
    else cardsByNote.set(card.noteId, [card]);
  }

  const excerptCountByDoc = new Map<string, number>();
  const excerptDocId = new Map<string, string>();
  for (const excerpt of excerpts) {
    excerptCountByDoc.set(
      excerpt.documentId,
      (excerptCountByDoc.get(excerpt.documentId) ?? 0) + 1,
    );
    excerptDocId.set(excerpt.id, excerpt.documentId);
  }

  const docById = new Map(documents.map((doc) => [doc.id, doc]));
  const scopedCourseId = courseId ?? notes[0]?.courseId ?? documents[0]?.courseId ?? "";

  // ---- 笔记 / 错题节点 -----------------------------------------------------
  const noteNodes: KnowledgeNode[] = [];
  for (const note of notes) {
    const linked = cardsByNote.get(note.id) ?? [];
    const links = extractWikilinks(note.contentMd ?? "");
    const firstRef = links.docRefs[0];
    const docId = note.documentId ?? firstRef?.docId;
    const scopedDocId = docId && docById.has(docId) ? docId : undefined;
    const page = firstRef && (!note.documentId || firstRef.docId === note.documentId) ? firstRef.page : undefined;
    const isMistake = note.noteType === "mistake";
    const unmasteredMistakeCount =
      isMistake && mistakeMastery(note.id, cards).state !== "mastered" ? 1 : 0;
    const ordinaryTags = note.tags
      .map((tag) => tag.trim())
      .filter((tag) => isOrdinaryTag(tag))
      .filter((tag, index, list) => list.indexOf(tag) === index);

    noteNodes.push({
      id: `note:${note.id}`,
      type: isMistake ? "mistake" : "note",
      title: note.title.trim() || (isMistake ? "未命名错题" : "未命名笔记"),
      courseId: note.courseId,
      mastery: noteMastery(note, linked, cards),
      noteCount: 1,
      mistakeCount: isMistake ? 1 : 0,
      unmasteredMistakeCount,
      flashcardCount: linked.length,
      masteredFlashcardCount: linked.filter((card) => card.state === 2).length,
      excerptCount: 0,
      docId: scopedDocId,
      page,
      tags: ordinaryTags,
      noteIds: [note.id],
      summary: summarizeMarkdown(note.contentMd) || "（暂无正文）",
    });
  }

  const noteNodeIdByNoteId = new Map(noteNodes.map((node) => [node.noteIds[0], node.id]));

  // ---- 教材节点 -----------------------------------------------------------
  const noteNodesByDoc = new Map<string, KnowledgeNode[]>();
  for (const node of noteNodes) {
    const docId = node.docId;
    if (!docId) continue;
    const list = noteNodesByDoc.get(docId);
    if (list) list.push(node);
    else noteNodesByDoc.set(docId, [node]);
  }

  const docNodes: KnowledgeNode[] = [];
  for (const doc of documents) {
    const children = noteNodesByDoc.get(doc.id) ?? [];
    const childNoteIds = new Set(children.map((node) => node.noteIds[0]));
    const docCards = cards.filter(
      (card) =>
        (card.noteId && childNoteIds.has(card.noteId)) ||
        (card.excerptId ? excerptDocId.get(card.excerptId) === doc.id : false),
    );
    const excerptCount = excerptCountByDoc.get(doc.id) ?? 0;
    // 空教材（无摘录、无关联笔记/错题、无闪卡）不进入知识地图与关系图谱，只保留在「阅读」书架。
    if (children.length === 0 && docCards.length === 0 && excerptCount === 0) {
      continue;
    }
    // 有子节点就按子节点聚合；没有子节点时，只划未学（有摘录却零笔记 / 零闪卡）。
    const derived = childMastery(children);
    const mastery: MasteryLevel = derived ?? (docCards.length > 0 ? "learning" : "unlearned");

    const tagUnion: string[] = [];
    for (const child of children) {
      for (const tag of child.tags) {
        if (!tagUnion.includes(tag)) tagUnion.push(tag);
      }
    }

    docNodes.push({
      id: `doc:${doc.id}`,
      type: "doc",
      title: doc.title.trim() || "未命名资料",
      courseId: doc.courseId,
      mastery,
      noteCount: children.filter((node) => node.type === "note").length,
      mistakeCount: children.filter((node) => node.type === "mistake").length,
      unmasteredMistakeCount: children.reduce(
        (sum, node) => sum + node.unmasteredMistakeCount,
        0,
      ),
      flashcardCount: docCards.length,
      masteredFlashcardCount: docCards.filter((card) => card.state === 2).length,
      excerptCount,
      docId: doc.id,
      page: undefined,
      tags: tagUnion.slice(0, 8),
      noteIds: children.map((node) => node.noteIds[0]),
      summary: `${doc.fileType || "资料"} · ${doc.pageCount || 0} 页 · 摘录 ${excerptCount} 条`,
    });
  }

  // ---- 主题节点 -----------------------------------------------------------
  // 直接复用笔记节点上已过滤好的普通标签，避免二次解析标签与 O(n²) 查找。
  const tagBuckets = new Map<string, KnowledgeNode[]>();
  for (const node of noteNodes) {
    for (const tag of node.tags) {
      const bucket = tagBuckets.get(tag);
      if (!bucket) tagBuckets.set(tag, [node]);
      else if (!bucket.includes(node)) bucket.push(node);
    }
  }

  const topicNodes: KnowledgeNode[] = [];
  for (const [tag, bucketNotes] of tagBuckets) {
    if (bucketNotes.length < 2) continue;
    const linkedCards = new Set<string>();
    const masteredCards = new Set<string>();
    for (const node of bucketNotes) {
      const noteId = node.noteIds[0];
      for (const card of cardsByNote.get(noteId) ?? []) {
        linkedCards.add(card.id);
        if (card.state === 2) masteredCards.add(card.id);
      }
    }
    const docIds = new Set<string>();
    for (const node of bucketNotes) {
      if (node.docId) docIds.add(node.docId);
    }
    let topicExcerpts = 0;
    for (const docId of docIds) topicExcerpts += excerptCountByDoc.get(docId) ?? 0;
    const derived = childMastery(bucketNotes) ?? "learning";
    const bucketCourseIds = new Set(bucketNotes.map((node) => node.courseId));
    const topicCourseId =
      courseId ?? (bucketCourseIds.size === 1 ? [...bucketCourseIds][0] : scopedCourseId);
    const topicNoteCount = bucketNotes.filter((node) => node.type === "note").length;
    const topicMistakeCount = bucketNotes.filter((node) => node.type === "mistake").length;

    topicNodes.push({
      id: `topic:${tag}`,
      type: "topic",
      title: tag,
      courseId: topicCourseId,
      mastery: derived,
      noteCount: topicNoteCount,
      mistakeCount: topicMistakeCount,
      unmasteredMistakeCount: bucketNotes.reduce(
        (sum, node) => sum + node.unmasteredMistakeCount,
        0,
      ),
      flashcardCount: linkedCards.size,
      masteredFlashcardCount: masteredCards.size,
      excerptCount: topicExcerpts,
      docId: undefined,
      page: undefined,
      tags: [tag],
      noteIds: bucketNotes.map((node) => node.noteIds[0]),
      summary: `主题「${tag}」：${topicNoteCount} 篇笔记 · ${topicMistakeCount} 道错题 · ${linkedCards.size} 张闪卡`,
    });
  }

  topicNodes.sort((a, b) => a.title.localeCompare(b.title, "zh-Hans-CN"));

  const nodes: KnowledgeNode[] = [...docNodes, ...topicNodes, ...noteNodes];

  // ---- 建边 ---------------------------------------------------------------
  const edges: KnowledgeEdge[] = [];
  const edgeKeys = new Set<string>();
  const pushEdge = (from: string, to: string, kind: KnowledgeEdgeKind, label?: string) => {
    const key = `${kind}|${from}|${to}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    const id = `${kind}:${from}->${to}`;
    edges.push(label ? { id, from, to, kind, label } : { id, from, to, kind });
  };

  const noteNodeByTitle = new Map<string, string>();
  for (const node of noteNodes) {
    const key = node.title.toLowerCase();
    if (!noteNodeByTitle.has(key)) noteNodeByTitle.set(key, node.id);
  }
  const docNodeIdByDocId = new Map(docNodes.map((node) => [node.docId ?? "", node.id]));
  const topicNodeIdByTag = new Map(topicNodes.map((node) => [node.title, node.id]));

  for (const note of notes) {
    const sourceId = noteNodeIdByNoteId.get(note.id);
    if (!sourceId) continue;
    const links = extractWikilinks(note.contentMd ?? "");
    for (const title of links.noteTitles) {
      const targetId = noteNodeByTitle.get(title.toLowerCase());
      if (targetId && targetId !== sourceId) pushEdge(sourceId, targetId, "wikilink", title);
    }
    for (const ref of links.docRefs) {
      const targetId = docNodeIdByDocId.get(ref.docId);
      if (targetId) {
        pushEdge(sourceId, targetId, "doc-ref", ref.page ? `P.${ref.page}` : undefined);
      }
    }
    if (note.documentId && docNodeIdByDocId.has(note.documentId)) {
      pushEdge(sourceId, docNodeIdByDocId.get(note.documentId)!, "belongs");
    }
    for (const rawTag of note.tags) {
      const tag = rawTag.trim();
      const targetId = topicNodeIdByTag.get(tag);
      if (targetId) pushEdge(sourceId, targetId, "tag", tag);
    }
  }

  // 闪卡正文里的 [[doc:<id>#<page>]] 也连到对应教材节点：
  // 有关联笔记的闪卡从笔记节点出发；仅摘录生成的闪卡从摘录所属教材出发。
  for (const card of cards) {
    const refs = extractWikilinks(`${card.frontMd ?? ""}\n${card.backMd ?? ""}`).docRefs;
    if (refs.length === 0) continue;
    const noteSourceId = card.noteId ? noteNodeIdByNoteId.get(card.noteId) : undefined;
    const excerptSourceId =
      !noteSourceId && card.excerptId
        ? docNodeIdByDocId.get(excerptDocId.get(card.excerptId) ?? "")
        : undefined;
    const sourceId = noteSourceId ?? excerptSourceId;
    if (!sourceId) continue;
    for (const ref of refs) {
      const targetId = docNodeIdByDocId.get(ref.docId);
      if (targetId && targetId !== sourceId) {
        pushEdge(sourceId, targetId, "doc-ref", ref.page ? `P.${ref.page}` : undefined);
      }
    }
  }

  return { nodes, edges, stats: computeStats(nodes) };
}

const LAYOUT_PADDING = 34;
const LAYOUT_LEAF_GAP = 16;
const LAYOUT_RELAX_ROUNDS = 90;

function nodeRadius(node: KnowledgeNode): number {
  return KNOWLEDGE_TYPE_META[node.type]?.radius ?? 8;
}

function clampLayoutNode(node: KnowledgeLayoutNode, w: number, h: number): void {
  const minX = LAYOUT_PADDING + node.radius;
  const maxX = Math.max(minX, w - LAYOUT_PADDING - node.radius);
  const minY = LAYOUT_PADDING + node.radius;
  const maxY = Math.max(minY, h - LAYOUT_PADDING - node.radius);
  node.x = Math.min(maxX, Math.max(minX, Number.isFinite(node.x) ? node.x : (minX + maxX) / 2));
  node.y = Math.min(maxY, Math.max(minY, Number.isFinite(node.y) ? node.y : (minY + maxY) / 2));
}

/**
 * 确定性碰撞松弛：按固定顺序两两把重叠节点推开，最后夹回画布内。
 * 不依赖随机数与时间——同一份输入永远得到完全相同的坐标。
 */
function relaxLayout(nodes: KnowledgeLayoutNode[], w: number, h: number): void {
  for (let round = 0; round < LAYOUT_RELAX_ROUNDS; round += 1) {
    let moved = false;
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius + LAYOUT_LEAF_GAP;
        if (dist >= minDist) continue;
        if (dist < 1e-6) {
          // 完全重合时用索引派生的固定角度分开，避免除以 0 产生 NaN。
          const angle = ((i + 1) * 2.399963229728653 + j * 0.917) % (Math.PI * 2);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          dist = 1;
        }
        const ux = dx / dist;
        const uy = dy / dist;
        const push = (minDist - dist) / 2 + 0.25;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
        moved = true;
      }
    }
    for (const node of nodes) clampLayoutNode(node, w, h);
    if (!moved) break;
  }
  for (const node of nodes) {
    node.x = Math.round(node.x * 100) / 100;
    node.y = Math.round(node.y * 100) / 100;
  }
}

/**
 * 确定性分层环状布局：教材 / 主题做内圈锚点，笔记 / 错题按归属锚点分扇区落在外圈，
 * 再做固定轮次的碰撞松弛避免节点重叠。纯函数、无随机数：同样的图 + 同样的宽高
 * 永远得到同样的坐标（便于快照断言与直接渲染 SVG）。
 */
export function layoutKnowledgeGraph(
  graph: KnowledgeGraph,
  width: number,
  height: number,
): KnowledgeLayoutNode[] {
  const w = Number.isFinite(width) && width > 0 ? width : 720;
  const h = Number.isFinite(height) && height > 0 ? height : 480;
  const cx = w / 2;
  const cy = h / 2;
  const rMax = Math.max(48, Math.min(w, h) / 2 - LAYOUT_PADDING);
  const sorted = [...graph.nodes].sort((a, b) =>
    a.id === b.id ? 0 : a.id < b.id ? -1 : 1,
  );
  const hubs = sorted.filter((node) => node.type === "doc" || node.type === "topic");
  const leaves = sorted.filter((node) => node.type === "note" || node.type === "mistake");
  const placed: KnowledgeLayoutNode[] = [];
  const push = (node: KnowledgeNode, x: number, y: number, layer: "hub" | "leaf") => {
    placed.push({
      id: node.id,
      x: Number.isFinite(x) ? x : cx,
      y: Number.isFinite(y) ? y : cy,
      radius: nodeRadius(node),
      layer,
    });
  };

  if (hubs.length === 0) {
    if (leaves.length === 0) return [];
    // 没有教材 / 主题：笔记 / 错题按间距需求围成一圈。
    const need =
      (leaves.length * (KNOWLEDGE_TYPE_META.note.radius * 2 + LAYOUT_LEAF_GAP)) / (Math.PI * 2);
    const ring = Math.min(rMax, Math.max(64, need));
    leaves.forEach((node, index) => {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / leaves.length;
      push(node, cx + ring * Math.cos(angle), cy + ring * Math.sin(angle), "leaf");
    });
  } else {
    const hubRing = hubs.length > 1 ? rMax * 0.34 : 0;
    hubs.forEach((hub, index) => {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / hubs.length;
      push(hub, cx + hubRing * Math.cos(angle), cy + hubRing * Math.sin(angle), "hub");
    });

    // 每条边只保留第一个锤定的归属（按边 id 排序，保证与 graph.edges 顺序无关）。
    const hubIds = new Set(hubs.map((hub) => hub.id));
    const leafOwner = new Map<string, string>();
    const sortedEdges = [...graph.edges].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const edge of sortedEdges) {
      const fromHub = hubIds.has(edge.from);
      const toHub = hubIds.has(edge.to);
      if (fromHub === toHub) continue;
      const leafId = fromHub ? edge.to : edge.from;
      const hubId = fromHub ? edge.from : edge.to;
      if (!leafOwner.has(leafId)) leafOwner.set(leafId, hubId);
    }

    const leavesByHub = new Map<string, KnowledgeNode[]>();
    leaves.forEach((leaf, index) => {
      const owner = leafOwner.get(leaf.id);
      const hubId = owner && hubIds.has(owner) ? owner : hubs[index % hubs.length].id;
      const list = leavesByHub.get(hubId);
      if (list) list.push(leaf);
      else leavesByHub.set(hubId, [leaf]);
    });

    const sectorWidth = (Math.PI * 2) / hubs.length;
    hubs.forEach((hub, hubIndex) => {
      const group = leavesByHub.get(hub.id) ?? [];
      if (group.length === 0) return;
      const baseAngle = -Math.PI / 2 + (Math.PI * 2 * hubIndex) / hubs.length;
      const spread = hubs.length > 1 ? sectorWidth * 0.82 : Math.PI * 2 * 0.94;
      const perRing = Math.min(10, Math.max(5, Math.ceil(group.length / 3)));
      const ringCount = Math.ceil(group.length / perRing);
      const minRatio = hubs.length > 1 ? 0.52 : 0.32;
      const ratioStep = ringCount > 1 ? (0.9 - minRatio) / (ringCount - 1) : 0;
      group.forEach((leaf, index) => {
        const ringIdx = Math.floor(index / perRing);
        const posInRing = index % perRing;
        const countInRing = Math.min(perRing, group.length - ringIdx * perRing);
        const ringSpan = spread * (ringIdx === 0 ? 1 : 0.88);
        const shift = ringIdx % 2 === 1 ? (ringSpan / Math.max(countInRing, 1)) * 0.5 : 0;
        const start = baseAngle - ringSpan / 2 + shift;
        const step = countInRing > 1 ? ringSpan / (countInRing - 1) : 0;
        const angle = start + step * posInRing;
        const radius = rMax * Math.max(minRatio, 0.9 - ratioStep * ringIdx);
        push(leaf, cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), "leaf");
      });
    });
  }

  relaxLayout(placed, w, h);
  return placed;
}

/** 按掌握状态 + 关键词过滤；保留两端都在结果集里的边，统计随结果集重算。 */
export function filterKnowledgeNodes(
  graph: KnowledgeGraph,
  filter: KnowledgeNodeFilter,
): KnowledgeGraph {
  const mastery = filter.mastery ?? "all";
  const query = (filter.query ?? "").trim().toLowerCase();
  const nodes = graph.nodes.filter((node) => {
    if (mastery !== "all" && node.mastery !== mastery) return false;
    if (!query) return true;
    return (
      node.title.toLowerCase().includes(query) ||
      node.summary.toLowerCase().includes(query) ||
      node.tags.some((tag) => tag.toLowerCase().includes(query))
    );
  });
  const ids = new Set(nodes.map((node) => node.id));
  const edges = graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
  return { nodes, edges, stats: computeStats(nodes) };
}

/**
 * 为一个（薄弱 / 只划未学 / 任意）知识点打包费曼抽查上下文。
 * `nonce` 由调用方传入（点击时用 Date.now()），纯测试可传固定值。
 */
export function buildFeynmanSeedFromNode(
  node: KnowledgeNode,
  notes: Note[],
  nonce = 0,
): FeynmanSeed {
  const sourceNotes = notes.filter((note) => node.noteIds.includes(note.id)).slice(0, 5);
  const masteryMeta = KNOWLEDGE_MASTERY_META[node.mastery];
  const typeMeta = KNOWLEDGE_TYPE_META[node.type];
  const lines: string[] = [
    `【费曼抽查】${node.title}`,
    "",
    `请用 3 分钟，像给一个完全没学过的同学讲课一样，把「${node.title}」讲清楚：`,
    "1) 先用一句话说清它是什么（定义 / 用途 / 适用条件）",
    "2) 再讲关键推导或解题步骤，并说明每一步为什么成立",
    "3) 最后指出最容易混淆的一点，并自问自答",
    "",
    `节点类型：${typeMeta.label} · 掌握状态：${masteryMeta.badge} ${masteryMeta.label}`,
    `关联规模：摘录 ${node.excerptCount} · 笔记 ${node.noteCount} · 错题 ${node.mistakeCount}（未掌握 ${node.unmasteredMistakeCount}） · 闪卡 ${node.masteredFlashcardCount}/${node.flashcardCount}`,
    node.summary ? `节点摘要：${node.summary}` : "",
    sourceNotes.length > 0
      ? `参考笔记：${sourceNotes.map((note) => `《${note.title}》`).join("、")}`
      : "参考笔记：暂无，请先回忆教材原文再讲",
    node.docId ? `原文定位：第 ${node.page ?? 1} 页` : "",
    "",
    "讲完后，把卡住的 2 个地方写成待补问题，并各给一个自查答案。",
  ];

  return {
    courseId: node.courseId,
    topic: node.title,
    mode: "feynman",
    sourceNoteIds: sourceNotes.map((note) => note.id),
    contextSummary: lines.filter((line, index, list) => line !== "" || list[index - 1] !== "").join("\n").trim(),
    nonce,
  };
}
