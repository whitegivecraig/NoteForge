import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { DocumentItem, ExcerptItem, Flashcard, Note } from "../lib/api";
import {
  KNOWLEDGE_MASTERY_META,
  KNOWLEDGE_MASTERY_SEQUENCE,
  KNOWLEDGE_TYPE_META,
  buildCourseKnowledgeGraph,
  buildFeynmanSeedFromNode,
  filterKnowledgeNodes,
  layoutKnowledgeGraph,
  type FeynmanSeed,
  type KnowledgeNode,
  type MasteryLevel,
} from "../lib/knowledgeMap";
import { SearchIcon, XIcon } from "./Icons";
import { useIsPhoneLayout } from "../lib/useMediaQuery";

const GRAPH_W = 800;
const GRAPH_H = 600;
const MIN_ZOOM = 0.55;
const MAX_ZOOM = 2.4;

type PanelView = "tree" | "graph";
type MasteryFilter = MasteryLevel | "all";

export interface KnowledgeMapPanelProps {
  /** null = 全部课程。 */
  courseId: string | null;
  documents?: DocumentItem[];
  excerpts?: ExcerptItem[];
  excerptsLoading?: boolean;
  excerptsError?: string | null;
  notes: Note[];
  flashcards?: Flashcard[];
  onOpenDocPage?: (docId: string, page?: number) => void;
  onOpenNote?: (noteId: string) => void;
  onPracticeMistakes?: (noteIds: string[]) => void;
  onStartFeynman?: (seed: FeynmanSeed) => void;
}

const MASTERY_SECTION_HINT: Record<MasteryLevel, string> = {
  weak: "有未掌握错题或高遗忘闪卡（lapses ≥ 2），优先攻克",
  unlearned: "教材已有摘录，但还没有关联笔记 / 闪卡（只划未学）",
  learning: "已有笔记或闪卡，仍在巩固中",
  mastered: "闪卡全部进入 Review 态且无未掌握错题",
};

const TYPE_SORT_ORDER: Record<KnowledgeNode["type"], number> = {
  doc: 0,
  topic: 1,
  mistake: 2,
  note: 3,
};

function sortByPriority(nodes: KnowledgeNode[], mastery: MasteryLevel): KnowledgeNode[] {
  const weight = (node: KnowledgeNode): number => {
    if (mastery === "weak") {
      if (node.type === "mistake") return 0;
      if (node.type === "note") return 1;
      if (node.type === "topic") return 2;
      return 3;
    }
    if (mastery === "unlearned") {
      if (node.type === "doc") return 0;
      if (node.type === "topic") return 1;
      return 2;
    }
    return TYPE_SORT_ORDER[node.type];
  };
  return [...nodes].sort((a, b) => {
    const diff = weight(a) - weight(b);
    if (diff !== 0) return diff;
    return a.title.localeCompare(b.title, "zh-Hans-CN");
  });
}

function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function statsText(node: KnowledgeNode): string {
  return `摘录 ${node.excerptCount} · 笔记 ${node.noteCount} · 错题 ${node.mistakeCount} · 闪卡 ${node.masteredFlashcardCount}/${node.flashcardCount}`;
}

function mistakeNoteIdsOf(node: KnowledgeNode, noteById: Map<string, Note>): string[] {
  return node.noteIds.filter((id) => noteById.get(id)?.noteType === "mistake");
}

function masteryChipStyle(mastery: MasteryLevel): { color: string; borderColor: string; backgroundColor: string } {
  const color = KNOWLEDGE_MASTERY_META[mastery].color;
  return { color, borderColor: `${color}55`, backgroundColor: `${color}14` };
}

interface NodeActionsProps {
  node: KnowledgeNode;
  noteById: Map<string, Note>;
  onOpenDocPage?: (docId: string, page?: number) => void;
  onOpenNote?: (noteId: string) => void;
  onPracticeMistakes?: (noteIds: string[]) => void;
  onFeynman?: (node: KnowledgeNode) => void;
}

function NodeActions({
  node,
  noteById,
  onOpenDocPage,
  onOpenNote,
  onPracticeMistakes,
  onFeynman,
}: NodeActionsProps) {
  const mistakeIds = mistakeNoteIdsOf(node, noteById);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {node.docId && onOpenDocPage && (
        <button
          type="button"
          data-testid="knowledge-open-doc"
          title={`直达原文第 ${node.page ?? 1} 页`}
          onClick={() => onOpenDocPage(node.docId as string, node.page ?? 1)}
          className="rounded-lg border border-ocean-500/30 bg-ocean-500/[0.08] px-2.5 py-1.5 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/15"
        >
          原文 P.{node.page ?? 1}
        </button>
      )}
      {node.noteIds.length > 0 && onOpenNote && (
        <button
          type="button"
          data-testid="knowledge-open-note"
          title="切回笔记列表并定位展开该笔记"
          onClick={() => onOpenNote(node.noteIds[0])}
          className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-meta font-semibold text-ink-600 transition hover:bg-ink-900/[0.05]"
        >
          打开关联笔记{node.noteIds.length > 1 ? ` (${node.noteIds.length})` : ""}
        </button>
      )}
      {node.mistakeCount > 0 && onPracticeMistakes && (
        <button
          type="button"
          data-testid="knowledge-practice-btn"
          title="用错题重刷台逐题遮盖解析并联动 FSRS"
          onClick={() =>
            onPracticeMistakes(mistakeIds.length > 0 ? mistakeIds : node.noteIds)
          }
          className={`rounded-lg border px-2.5 py-1.5 text-meta font-semibold transition ${
            node.unmasteredMistakeCount > 0
              ? "border-vermilion-500/35 bg-vermilion-500/10 text-vermilion-600 hover:bg-vermilion-500/20"
              : "border-ink-900/15 bg-paper-50 text-ink-600 hover:bg-ink-900/[0.05]"
          }`}
        >
          去重刷{node.mistakeCount > 1 ? ` (${node.mistakeCount})` : ""}
        </button>
      )}
      {onFeynman && (
        <button
          type="button"
          data-testid="knowledge-feynman-btn"
          title="打包节点上下文，生成结构化费曼抽查草稿"
          onClick={() => onFeynman(node)}
          className="rounded-lg border border-amber-500/35 bg-amber-400/15 px-2.5 py-1.5 text-meta font-semibold text-amber-800 transition hover:bg-amber-400/25"
        >
          发起费曼抽查
        </button>
      )}
    </div>
  );
}

interface KnowledgeNodeCardProps extends Omit<NodeActionsProps, "onFeynman"> {
  onFeynman?: (node: KnowledgeNode) => void;
}

function KnowledgeNodeCard({
  node,
  noteById,
  onOpenDocPage,
  onOpenNote,
  onPracticeMistakes,
  onFeynman,
}: KnowledgeNodeCardProps) {
  const mastery = KNOWLEDGE_MASTERY_META[node.mastery];
  const typeMeta = KNOWLEDGE_TYPE_META[node.type];
  const linkedNotes = node.noteIds
    .map((id) => noteById.get(id))
    .filter((note): note is Note => Boolean(note));
  const isCluster = node.type === "doc" || node.type === "topic";
  const previewNotes = isCluster ? linkedNotes.slice(0, 3) : [];
  const hiddenCount = Math.max(0, linkedNotes.length - previewNotes.length);

  return (
    <article
      data-testid="knowledge-map-card"
      data-node-id={node.id}
      data-node-type={node.type}
      data-mastery={node.mastery}
      className="relative overflow-hidden rounded-2xl border border-ink-900/10 bg-paper-50/75 p-3.5 pl-4 transition hover:border-ink-900/20 hover:bg-paper-50 hover:shadow-card"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-1.5"
        style={{ backgroundColor: mastery.color }}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="chip border-ink-900/10 bg-paper-50/80 text-ink-600">
          {typeMeta.icon} {typeMeta.label}
        </span>
        <span className="chip" style={masteryChipStyle(node.mastery)}>
          {mastery.badge} {mastery.label}
        </span>
        {node.tags.slice(0, 4).map((tag) => (
          <span
            key={tag}
            className="rounded-md bg-ink-900/[0.045] px-1.5 py-0.5 text-meta font-medium text-ink-500"
          >
            #{tag}
          </span>
        ))}
      </div>
      <h4 className="mt-2 break-words font-display text-sm font-bold leading-snug text-ink-900">
        {node.title}
      </h4>
      <p className="mt-1 line-clamp-2 text-meta leading-relaxed text-ink-500">{node.summary}</p>
      {previewNotes.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {previewNotes.map((note) => (
            <button
              key={note.id}
              type="button"
              data-testid="knowledge-note-chip"
              disabled={!onOpenNote}
              onClick={() => onOpenNote?.(note.id)}
              className="max-w-full truncate rounded-md border border-ink-900/10 bg-paper-50/70 px-1.5 py-0.5 text-meta font-medium text-ink-600 transition hover:border-ink-900/25 hover:bg-paper-50 disabled:cursor-default"
            >
              📝 {note.title || "未命名笔记"}
            </button>
          ))}
          {hiddenCount > 0 && <span className="text-meta text-ink-400">+{hiddenCount}</span>}
        </div>
      )}
      <p data-testid="knowledge-card-stats" className="mt-2.5 text-meta font-medium text-ink-500">
        {statsText(node)}
      </p>
      <NodeActions
        node={node}
        noteById={noteById}
        onOpenDocPage={onOpenDocPage}
        onOpenNote={onOpenNote}
        onPracticeMistakes={onPracticeMistakes}
        onFeynman={onFeynman}
      />
    </article>
  );
}

interface KnowledgeNodeDetailProps extends Omit<NodeActionsProps, "onFeynman"> {
  neighborTitles: string[];
  edgeCount: number;
  onClose: () => void;
  onFeynman?: (node: KnowledgeNode) => void;
}

function KnowledgeNodeDetail({
  node,
  noteById,
  neighborTitles,
  edgeCount,
  onClose,
  onOpenDocPage,
  onOpenNote,
  onPracticeMistakes,
  onFeynman,
}: KnowledgeNodeDetailProps) {
  const mastery = KNOWLEDGE_MASTERY_META[node.mastery];
  const typeMeta = KNOWLEDGE_TYPE_META[node.type];
  const linkedNotes = node.noteIds
    .map((id) => noteById.get(id))
    .filter((note): note is Note => Boolean(note))
    .slice(0, 3);

  return (
    <aside
      data-testid="knowledge-node-detail"
      data-node-id={node.id}
      data-node-type={node.type}
      data-mastery={node.mastery}
      className="rounded-2xl border border-ink-900/10 bg-paper-50/85 p-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="chip border-ink-900/10 bg-paper-50/80 text-ink-600">
            {typeMeta.icon} {typeMeta.label}
          </span>
          <span className="chip" style={masteryChipStyle(node.mastery)}>
            {mastery.badge} {mastery.label}
          </span>
        </div>
        <button
          type="button"
          aria-label="取消选中节点"
          title="取消选中"
          onClick={onClose}
          className="icon-btn !h-8 !w-8"
        >
          <XIcon className="h-3.5 w-3.5" />
        </button>
      </div>
      <h4 className="mt-2 break-words font-display text-base font-bold leading-snug text-ink-900">
        {node.title}
      </h4>
      <p className="mt-1.5 text-meta leading-relaxed text-ink-500">{node.summary}</p>
      <p data-testid="knowledge-detail-stats" className="mt-2 text-meta font-medium text-ink-500">
        {statsText(node)}
      </p>
      {neighborTitles.length > 0 && (
        <p className="mt-2 text-meta leading-relaxed text-ink-400">
          邻接：{neighborTitles.slice(0, 4).join("、")}
          {neighborTitles.length > 4 ? ` 等 ${edgeCount} 条连线` : `（${edgeCount} 条连线）`}
        </p>
      )}
      {linkedNotes.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {linkedNotes.map((note) => (
            <button
              key={note.id}
              type="button"
              data-testid="knowledge-note-chip"
              disabled={!onOpenNote}
              onClick={() => onOpenNote?.(note.id)}
              className="max-w-full truncate rounded-md border border-ink-900/10 bg-paper-50/70 px-1.5 py-0.5 text-meta font-medium text-ink-600 transition hover:border-ink-900/25 hover:bg-paper-50 disabled:cursor-default"
            >
              📝 {note.title || "未命名笔记"}
            </button>
          ))}
        </div>
      )}
      <NodeActions
        node={node}
        noteById={noteById}
        onOpenDocPage={onOpenDocPage}
        onOpenNote={onOpenNote}
        onPracticeMistakes={onPracticeMistakes}
        onFeynman={onFeynman}
      />
    </aside>
  );
}

export function KnowledgeMapPanel({
  courseId,
  documents = [],
  excerpts = [],
  excerptsLoading = false,
  excerptsError = null,
  notes,
  flashcards = [],
  onOpenDocPage,
  onOpenNote,
  onPracticeMistakes,
  onStartFeynman,
}: KnowledgeMapPanelProps) {
  const [masteryFilter, setMasteryFilter] = useState<MasteryFilter>("all");
  const [query, setQuery] = useState("");
  const [panelView, setPanelView] = useState<PanelView>("tree");
  // v2.3.0 手机版（< 640px）：默认隐藏复杂力导向关系图谱，手机端只用知识树 / 盲区矩阵。
  const isPhone = useIsPhoneLayout();
  const effectiveView: PanelView = isPhone ? "tree" : panelView;
  useEffect(() => {
    if (isPhone && panelView === "graph") setPanelView("tree");
  }, [isPhone, panelView]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [camera, setCamera] = useState({ zoom: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const nonceRef = useRef(Date.now());
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const movedRef = useRef(false);
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null);

  const fullGraph = useMemo(
    () => buildCourseKnowledgeGraph({ courseId, documents, excerpts, notes, flashcards }),
    [courseId, documents, excerpts, notes, flashcards],
  );
  const filteredGraph = useMemo(
    () => filterKnowledgeNodes(fullGraph, { mastery: masteryFilter, query }),
    [fullGraph, masteryFilter, query],
  );
  const noteById = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);
  const layout = useMemo(
    () => layoutKnowledgeGraph(filteredGraph, GRAPH_W, GRAPH_H),
    [filteredGraph],
  );
  const layoutById = useMemo(() => new Map(layout.map((pos) => [pos.id, pos])), [layout]);
  const nodeById = useMemo(
    () => new Map(filteredGraph.nodes.map((node) => [node.id, node])),
    [filteredGraph.nodes],
  );
  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;

  // 筛选后原有选中节点可能已不在结果集里：自动取消选中。
  useEffect(() => {
    if (selectedNodeId && !nodeById.has(selectedNodeId)) setSelectedNodeId(null);
  }, [nodeById, selectedNodeId]);

  const neighbors = useMemo(() => {
    if (!selectedNode) {
      return { ids: new Set<string>(), titles: [] as string[], edgeCount: 0 };
    }
    const ids = new Set<string>();
    const titles: string[] = [];
    let edgeCount = 0;
    for (const edge of filteredGraph.edges) {
      if (edge.from !== selectedNode.id && edge.to !== selectedNode.id) continue;
      edgeCount += 1;
      const otherId = edge.from === selectedNode.id ? edge.to : edge.from;
      ids.add(otherId);
      const title = nodeById.get(otherId)?.title;
      if (title && !titles.includes(title)) titles.push(title);
    }
    return { ids, titles, edgeCount };
  }, [filteredGraph.edges, nodeById, selectedNode]);

  // 鼠标滚轮缩放：原生监听 + passive:false 才能阻止页面跟着滚动。
  useEffect(() => {
    if (effectiveView !== "graph") return;
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const scale = Math.min(rect.width / GRAPH_W, rect.height / GRAPH_H) || 1;
      const vx = (event.clientX - rect.left - rect.width / 2) / scale + GRAPH_W / 2;
      const vy = (event.clientY - rect.top - rect.height / 2) / scale + GRAPH_H / 2;
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      setCamera((prev) => {
        const zoom = clampZoom(prev.zoom * factor);
        const ratio = zoom / prev.zoom;
        return { zoom, x: vx - (vx - prev.x) * ratio, y: vy - (vy - prev.y) * ratio };
      });
    };
    svg.addEventListener("wheel", handleWheel, { passive: false });
    return () => svg.removeEventListener("wheel", handleWheel);
  }, [effectiveView]);

  const zoomTo = (nextZoom: number) => {
    setCamera((prev) => {
      const zoom = clampZoom(nextZoom);
      const ratio = zoom / prev.zoom;
      const cx = GRAPH_W / 2;
      const cy = GRAPH_H / 2;
      return { zoom, x: cx - (cx - prev.x) * ratio, y: cy - (cy - prev.y) * ratio };
    });
  };

  const unitsPerPx = () => {
    const svg = svgRef.current;
    if (!svg) return 1;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return 1;
    const scale = Math.min(rect.width / GRAPH_W, rect.height / GRAPH_H);
    return scale > 0 ? 1 / scale : 1;
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const svg = svgRef.current;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 1) {
      movedRef.current = false;
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
      };
      try {
        svg?.setPointerCapture(event.pointerId);
      } catch {
        // 某些 WebView 不支持 pointer capture：退化为普通拖拽即可。
      }
      setDragging(true);
    } else if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        zoom: cameraRef.current.zoom,
      };
      dragRef.current = null;
      movedRef.current = true;
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size >= 2 && pinchRef.current) {
      const [a, b] = [...pointersRef.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const nextZoom = clampZoom(pinchRef.current.zoom * (distance / pinchRef.current.distance));
      setCamera((prev) => ({ ...prev, zoom: nextZoom }));
      return;
    }
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (
      !movedRef.current &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5
    ) {
      movedRef.current = true;
    }
    if (!movedRef.current) return;
    const unit = unitsPerPx();
    const dx = (event.clientX - drag.lastX) * unit;
    const dy = (event.clientY - drag.lastY) * unit;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (dx === 0 && dy === 0) return;
    setCamera((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
  };

  const handlePointerEnd = (event: ReactPointerEvent<SVGSVGElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 1) {
      const [pointerId, point] = [...pointersRef.current.entries()][0];
      dragRef.current = {
        pointerId,
        startX: point.x,
        startY: point.y,
        lastX: point.x,
        lastY: point.y,
      };
    }
    if (pointersRef.current.size === 0) {
      dragRef.current = null;
      setDragging(false);
      // 拖拽结束紧随其后的 click 仍要按 movedRef=true 忽略；下一拍再复位，
      // 保证之后每次新的点选不会受上一次拖拽残留影响。
      window.setTimeout(() => {
        if (pointersRef.current.size === 0) movedRef.current = false;
      }, 0);
    }
  };

  const handleFeynman = (node: KnowledgeNode) => {
    if (!onStartFeynman) return;
    const now = Date.now();
    const nonce = Math.max(now, nonceRef.current + 1);
    nonceRef.current = nonce;
    onStartFeynman(buildFeynmanSeedFromNode(node, notes, nonce));
  };

  const stats = fullGraph.stats;
  const coveragePct = Math.round(stats.coverageRate * 100);
  const filterBadges: Array<{ value: MasteryFilter; testId: string; label: string; count: number }> = [
    { value: "all", testId: "knowledge-filter-all", label: "全部", count: stats.total },
    { value: "weak", testId: "knowledge-filter-weak", label: "🔴 薄弱点", count: stats.weak },
    {
      value: "unlearned",
      testId: "knowledge-filter-unlearned",
      label: "⚪ 只划未学",
      count: stats.unlearned,
    },
    {
      value: "learning",
      testId: "knowledge-filter-learning",
      label: "🟡 巩固中",
      count: stats.learning,
    },
    {
      value: "mastered",
      testId: "knowledge-filter-mastered",
      label: "🟢 已掌握",
      count: stats.mastered,
    },
  ];

  return (
    <div
      data-testid="knowledge-map-panel"
      data-ready={excerptsLoading ? "false" : "true"}
      data-view={effectiveView}
      className="mt-4 space-y-3"
    >
      {/* 掌握度概览 + 筛选 + 视图切换 */}
      <div className="rounded-2xl border border-ink-900/10 bg-paper-50/70 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-ink-800">课程知识网络</p>
            <p className="mt-0.5 text-meta leading-relaxed text-ink-400">
              自动聚合教材 · 摘录 · 笔记双链 · 标签 · 错题 · FSRS 闪卡
            </p>
          </div>
          <div className="w-full min-w-[160px] sm:w-auto sm:max-w-[240px] sm:flex-1">
            <div className="flex items-center justify-between text-meta font-semibold text-ink-500">
              <span>知识覆盖率</span>
              <span data-testid="knowledge-coverage-rate">{coveragePct}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="知识覆盖率"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={coveragePct}
              className="mt-1 h-2 overflow-hidden rounded-full bg-ink-900/10"
            >
              <div
                className="h-full rounded-full bg-emerald-600 transition-all"
                style={{ width: `${coveragePct}%` }}
              />
            </div>
            <p className="mt-1 text-meta text-ink-400">
              已掌握 {stats.mastered} / 共 {stats.total} 个知识点
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5" data-testid="knowledge-filter-bar">
          {filterBadges.map((badge) => {
            const active = masteryFilter === badge.value;
            return (
              <button
                key={badge.value}
                type="button"
                data-testid={badge.testId}
                aria-pressed={active}
                onClick={() =>
                  setMasteryFilter((prev) => {
                    if (badge.value === "all") return "all";
                    return prev === badge.value ? "all" : badge.value;
                  })
                }
                className={`rounded-lg border px-2.5 py-1 text-meta font-semibold transition ${
                  active
                    ? "border-ink-900 bg-ink-900 text-paper-50"
                    : "border-ink-900/10 bg-paper-50/80 text-ink-600 hover:bg-paper-50"
                }`}
              >
                {badge.label} ({badge.count})
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="知识地图视图"
            className="inline-flex gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50/80 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveView === "tree"}
              data-testid="knowledge-view-tree"
              onClick={() => setPanelView("tree")}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                effectiveView === "tree"
                  ? "bg-ink-900 text-paper-50 shadow-sm"
                  : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
              }`}
            >
              知识树 / 盲区矩阵
            </button>
            {isPhone ? (
              <span
                data-testid="knowledge-graph-phone-hidden"
                className="inline-flex min-h-[36px] items-center rounded-lg px-3 py-1.5 text-meta font-medium text-ink-400"
                title="关系图谱节点密集、需要拖拽缩放，手机端默认隐藏，请在平板或电脑上查看"
              >
                关系图谱（大屏可用）
              </span>
            ) : (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView === "graph"}
                data-testid="knowledge-view-graph"
                onClick={() => setPanelView("graph")}
                className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  effectiveView === "graph"
                    ? "bg-ink-900 text-paper-50 shadow-sm"
                    : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
                }`}
              >
                关系图谱
              </button>
            )}
          </div>
          <div className="relative min-w-[180px] flex-1 sm:max-w-[260px]">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              data-testid="knowledge-search-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              type="search"
              placeholder="搜索知识点 / 标签…"
              aria-label="搜索知识点"
              className="field !py-2 !pl-9 text-xs"
              autoComplete="off"
            />
          </div>
        </div>

        {excerptsLoading && (
          <p data-testid="knowledge-excerpts-loading" className="mt-2 text-meta text-ink-400">
            正在按需读取当前课程摘录…
          </p>
        )}
        {excerptsError && (
          <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-400/10 px-2.5 py-1.5 text-meta text-amber-800">
            {excerptsError}
          </p>
        )}
      </div>

      {fullGraph.nodes.length === 0 ? (
        <div
          data-testid="knowledge-map-empty"
          className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-8 text-center"
        >
          <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-ink-900/[0.05] text-lg">
            🧭
          </span>
          <p className="mt-3 text-sm font-semibold text-ink-800">
            这门课还没有可绘制知识网络的内容
          </p>
          <p className="mx-auto mt-1 max-w-md text-body leading-relaxed text-ink-400">
            添加教材并做几条摘录，或写下带标签 / [[双链]] 的笔记、错题与闪卡后，知识地图会自动生成。
          </p>
        </div>
      ) : filteredGraph.nodes.length === 0 ? (
        <div
          data-testid="knowledge-map-no-match"
          className="rounded-2xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-4 py-8 text-center"
        >
          <p className="text-sm font-semibold text-ink-800">没有匹配当前筛选的知识点</p>
          <p className="mt-1 text-body text-ink-400">换个关键词，或清除掌握度筛选再试。</p>
          <button
            type="button"
            onClick={() => {
              setMasteryFilter("all");
              setQuery("");
            }}
            className="btn-secondary mx-auto mt-3 !px-4 !py-2 text-xs"
          >
            清除筛选
          </button>
        </div>
      ) : effectiveView === "tree" ? (
        <div data-testid="knowledge-tree-view" className="space-y-3">
          {KNOWLEDGE_MASTERY_SEQUENCE.map((mastery) => {
            const meta = KNOWLEDGE_MASTERY_META[mastery];
            const group = sortByPriority(
              filteredGraph.nodes.filter((node) => node.mastery === mastery),
              mastery,
            );
            if (group.length === 0) return null;
            return (
              <section
                key={mastery}
                data-testid={`knowledge-section-${mastery}`}
                aria-label={`${meta.label} 知识点`}
              >
                <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-800">
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: meta.color }}
                    />
                    {meta.badge} {meta.label}
                    <span className="text-meta font-semibold text-ink-400">({group.length})</span>
                  </span>
                  <span className="text-meta text-ink-400">{MASTERY_SECTION_HINT[mastery]}</span>
                </div>
                <div className="grid gap-2.5 md:grid-cols-2">
                  {group.map((node) => (
                    <KnowledgeNodeCard
                      key={node.id}
                      node={node}
                      noteById={noteById}
                      onOpenDocPage={onOpenDocPage}
                      onOpenNote={onOpenNote}
                      onPracticeMistakes={onPracticeMistakes}
                      onFeynman={onStartFeynman ? handleFeynman : undefined}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div data-testid="knowledge-graph-view" className="space-y-2">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_15rem] lg:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="min-w-0">
              <div
                className={`relative h-[360px] overflow-hidden rounded-2xl border border-ink-900/10 bg-paper-100/60 sm:h-[460px] lg:h-[clamp(340px,calc(100dvh-22rem),600px)] ${
                  dragging ? "cursor-grabbing" : "cursor-grab"
                }`}
              >
                <svg
                  ref={svgRef}
                  data-testid="knowledge-graph-svg"
                  role="img"
                  aria-label="课程知识关系图谱"
                  viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`}
                  preserveAspectRatio="xMidYMid meet"
                  className="h-full w-full touch-none select-none"
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerEnd}
                  onPointerCancel={handlePointerEnd}
                  onClick={() => {
                    if (!movedRef.current) setSelectedNodeId(null);
                  }}
                >
                  <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.zoom})`}>
                    {filteredGraph.edges.map((edge) => {
                      const from = layoutById.get(edge.from);
                      const to = layoutById.get(edge.to);
                      if (!from || !to) return null;
                      const active = Boolean(
                        selectedNode &&
                          (edge.from === selectedNode.id || edge.to === selectedNode.id),
                      );
                      const dimmed = Boolean(selectedNode && !active);
                      const dash =
                        edge.kind === "doc-ref"
                          ? "6 4"
                          : edge.kind === "tag"
                            ? "2 4"
                            : edge.kind === "belongs"
                              ? "2 2"
                              : undefined;
                      return (
                        <line
                          key={edge.id}
                          data-testid="knowledge-graph-edge"
                          data-kind={edge.kind}
                          data-active={active ? "true" : "false"}
                          x1={from.x}
                          y1={from.y}
                          x2={to.x}
                          y2={to.y}
                          stroke={active ? "#e79a2b" : "#7c8fa8"}
                          strokeWidth={active ? 2.6 : 1.4}
                          strokeDasharray={dash}
                          strokeOpacity={dimmed ? 0.14 : active ? 0.95 : 0.5}
                          strokeLinecap="round"
                        />
                      );
                    })}
                    {layout.map((pos) => {
                      const node = nodeById.get(pos.id);
                      if (!node) return null;
                      const meta = KNOWLEDGE_MASTERY_META[node.mastery];
                      const typeMeta = KNOWLEDGE_TYPE_META[node.type];
                      const active = selectedNode?.id === node.id;
                      const neighbor = Boolean(selectedNode && neighbors.ids.has(node.id));
                      const dimmed = Boolean(selectedNode && !active && !neighbor);
                      const isHub = pos.layer === "hub";
                      const label =
                        node.title.length > 9 ? `${node.title.slice(0, 9)}…` : node.title;
                      return (
                        <g
                          key={node.id}
                          data-testid="knowledge-graph-node"
                          data-node-id={node.id}
                          data-node-type={node.type}
                          data-mastery={node.mastery}
                          data-active={active ? "true" : "false"}
                          transform={`translate(${pos.x} ${pos.y})`}
                          opacity={dimmed ? 0.28 : 1}
                          className="cursor-pointer"
                          onClick={(event) => {
                            event.stopPropagation();
                            if (movedRef.current) return;
                            setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
                          }}
                        >
                          {active && (
                            <circle
                              r={pos.radius + 6}
                              fill="none"
                              stroke={meta.color}
                              strokeWidth={2.5}
                              strokeOpacity={0.85}
                            />
                          )}
                          {isHub ? (
                            <rect
                              x={-pos.radius}
                              y={-pos.radius}
                              width={pos.radius * 2}
                              height={pos.radius * 2}
                              rx={6}
                              fill={meta.color}
                              stroke="#ffffff"
                              strokeWidth={1.5}
                            >
                              <title>{`${typeMeta.label} · ${node.title}`}</title>
                            </rect>
                          ) : (
                            <circle
                              r={pos.radius}
                              fill={meta.color}
                              stroke="#ffffff"
                              strokeWidth={1.5}
                            >
                              <title>{`${typeMeta.label} · ${node.title}`}</title>
                            </circle>
                          )}
                          {isHub && (
                            <text
                              textAnchor="middle"
                              dy="0.35em"
                              fontSize={Math.round(pos.radius * 1.15)}
                              pointerEvents="none"
                            >
                              {typeMeta.icon}
                            </text>
                          )}
                          <text
                            y={pos.radius + 13}
                            textAnchor="middle"
                            fontSize={12}
                            fontWeight={isHub ? 700 : 500}
                            fill="currentColor"
                            strokeWidth={3}
                            strokeLinejoin="round"
                            paintOrder="stroke"
                            pointerEvents="none"
                            style={{ stroke: "rgb(var(--c-paper-50))" }}
                            className={active ? "text-ink-950" : "text-ink-700"}
                          >
                            {label}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                </svg>

                <div className="absolute right-2 top-2 flex items-center gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50/95 p-0.5 shadow-soft">
                  <button
                    type="button"
                    data-testid="knowledge-zoom-out"
                    aria-label="缩小图谱"
                    title="缩小"
                    onClick={() => zoomTo(camera.zoom / 1.18)}
                    className="grid h-8 w-8 place-items-center rounded-lg text-sm font-bold text-ink-600 transition hover:bg-ink-900/[0.06]"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    data-testid="knowledge-zoom-reset"
                    title="重置缩放与平移"
                    onClick={() => setCamera({ zoom: 1, x: 0, y: 0 })}
                    className="min-w-[3.25rem] rounded-lg px-1.5 py-1 text-meta font-semibold tabular-nums text-ink-600 transition hover:bg-ink-900/[0.06]"
                  >
                    {Math.round(camera.zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    data-testid="knowledge-zoom-in"
                    aria-label="放大图谱"
                    title="放大"
                    onClick={() => zoomTo(camera.zoom * 1.18)}
                    className="grid h-8 w-8 place-items-center rounded-lg text-sm font-bold text-ink-600 transition hover:bg-ink-900/[0.06]"
                  >
                    +
                  </button>
                </div>

                <div className="pointer-events-none absolute bottom-2 left-2 rounded-lg border border-ink-900/10 bg-paper-50/90 px-2 py-1 text-meta text-ink-500">
                  滚轮缩放 · 拖拽平移 · 点节点看详情
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-500">
                {KNOWLEDGE_MASTERY_SEQUENCE.map((mastery) => (
                  <span key={mastery} className="inline-flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: KNOWLEDGE_MASTERY_META[mastery].color }}
                    />
                    {KNOWLEDGE_MASTERY_META[mastery].label}
                  </span>
                ))}
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="inline-block h-px w-4 bg-ink-500" />
                  wikilink 实线
                </span>
                <span className="inline-flex items-center gap-1">
                  <span
                    aria-hidden="true"
                    className="inline-block w-4 border-t border-dashed border-ink-500"
                  />
                  doc-ref 虚线
                </span>
              </div>
            </div>

            <div className="min-w-0 lg:sticky lg:top-2 lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto">
              {selectedNode ? (
                <KnowledgeNodeDetail
                  node={selectedNode}
                  noteById={noteById}
                  neighborTitles={neighbors.titles}
                  edgeCount={neighbors.edgeCount}
                  onClose={() => setSelectedNodeId(null)}
                  onOpenDocPage={onOpenDocPage}
                  onOpenNote={onOpenNote}
                  onPracticeMistakes={onPracticeMistakes}
                  onFeynman={onStartFeynman ? handleFeynman : undefined}
                />
              ) : (
                <aside
                  data-testid="knowledge-node-detail-empty"
                  className="rounded-2xl border border-dashed border-ink-900/15 bg-paper-50/60 p-3.5 text-meta leading-relaxed text-ink-400"
                >
                  点击图谱中的任意节点，在这里查看摘要、邻接关系，并直接 看原文 / 看笔记 / 发起费曼抽查。
                </aside>
              )}
            </div>
          </div>

          <p data-testid="knowledge-graph-summary" className="text-meta text-ink-400">
            当前筛选：{filteredGraph.nodes.length} 个节点 · {filteredGraph.edges.length} 条连线（完整网络{" "}
            {fullGraph.nodes.length} 节点 / {fullGraph.edges.length} 连线）
          </p>
        </div>
      )}
    </div>
  );
}