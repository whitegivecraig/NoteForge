import { useEffect, useState } from "react";
import penIcon from "../assets/penbox/penbox-pen.png";
import highlighterIcon from "../assets/penbox/penbox-highlighter.png";
import eraserIcon from "../assets/penbox/penbox-eraser.png";
import boxIcon from "../assets/penbox/penbox-box.png";
import {
  PEN_BOX_COLORS,
  PEN_BOX_MAX,
  PEN_BOX_TOOLS,
  PEN_BOX_TOOL_LABELS,
  PEN_BOX_WIDTHS,
  findMatchingPen,
  loadPenBox,
  newPenId,
  normalizeHexColor,
  normalizePenWidth,
  savePenBox,
  saveLastPen,
  type PenBoxCurrent,
  type PenBoxPen,
  type PenBoxTool,
} from "../lib/penBox";

export const PEN_BOX_TOOL_ICONS: Record<PenBoxTool, string> = {
  pen: penIcon,
  highlighter: highlighterIcon,
  eraser: eraserIcon,
};
export { boxIcon as PEN_BOX_ICON };

interface PenBoxPanelProps {
  open: boolean;
  current: PenBoxCurrent;
  /** 选中某支收藏笔（调用方负责应用工具 / 颜色 / 线宽，或在划词页带预置回跳原生手写页）。 */
  onPick: (pen: PenBoxPen) => void;
  onClose: () => void;
}

interface EditorDraft {
  id: string | null;
  name: string;
  tool: PenBoxTool;
  color: string;
  width: number;
}

function PenStrokePreview({ pen }: { pen: PenBoxPen }) {
  if (pen.tool === "eraser") {
    return (
      <svg width="38" height="20" viewBox="0 0 38 20" aria-hidden="true" className="shrink-0">
        <line
          x1="5"
          y1="10"
          x2="33"
          y2="10"
          stroke="#94A3B8"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="1 5"
        />
      </svg>
    );
  }
  const sw =
    pen.tool === "highlighter"
      ? Math.min(15, Math.max(3, pen.width * 1.6))
      : Math.min(12, Math.max(1.5, pen.width * 1.1));
  return (
    <svg width="38" height="20" viewBox="0 0 38 20" aria-hidden="true" className="shrink-0">
      <line
        x1="5"
        y1="10"
        x2="33"
        y2="10"
        stroke={pen.color}
        strokeWidth={sw}
        strokeLinecap="round"
        opacity={pen.tool === "highlighter" ? 0.55 : 1}
      />
    </svg>
  );
}

/**
 * v2.4.x 笔盒面板：列出收藏的笔（工具 + 颜色 + 线宽 + 名称），点选即用；
 * 支持新建、编辑、删除（名称 / 工具 / 颜色 / 线宽全部可自定义）、收藏当前笔。
 * 与 Kotlin 原生手写页共用同一份笔盒数据（Android 端经原生桥读写 SharedPreferences）。
 */
export function PenBoxPanel({ open, current, onPick, onClose }: PenBoxPanelProps) {
  const [pens, setPens] = useState<PenBoxPen[]>(() => loadPenBox());
  const [editing, setEditing] = useState<EditorDraft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPens(loadPenBox());
    setEditing(null);
    setNotice(null);
  }, [open]);

  // 同步拉到其它设备的笔盒预设后刷新当前面板列表。
  useEffect(() => {
    const onUserStateChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ ids?: string[] }>).detail;
      const ids = detail?.ids;
      if (!Array.isArray(ids) || !ids.includes("pen-box")) return;
      setPens(loadPenBox());
    };
    window.addEventListener("nf-user-state-changed", onUserStateChanged);
    return () => window.removeEventListener("nf-user-state-changed", onUserStateChanged);
  }, []);

  if (!open) return null;

  const activePen = findMatchingPen(pens, current.tool, current.color, current.width);

  const commit = (next: PenBoxPen[], message?: string) => {
    savePenBox(next);
    setPens(next);
    setNotice(message ?? null);
  };

  const startCreate = () => {
    setNotice(null);
    setEditing({
      id: null,
      name: "",
      tool: current.tool,
      color: normalizeHexColor(current.color) ?? "#142238",
      width: normalizePenWidth(current.width) ?? 4,
    });
  };

  const startEdit = (pen: PenBoxPen) => {
    setNotice(null);
    setEditing({ ...pen });
  };

  const collectCurrent = () => {
    if (pens.length >= PEN_BOX_MAX) {
      setNotice(`笔盒最多 ${PEN_BOX_MAX} 支，请先删除不用的笔`);
      return;
    }
    if (activePen) {
      setNotice(`当前笔已在笔盒中：「${activePen.name}」`);
      return;
    }
    const color = normalizeHexColor(current.color) ?? "#142238";
    const width = normalizePenWidth(current.width) ?? 4;
    const pen: PenBoxPen = {
      id: newPenId(),
      name: `${PEN_BOX_TOOL_LABELS[current.tool]} ${width}`,
      tool: current.tool,
      color,
      width,
    };
    commit([...pens, pen], `已收藏当前笔：${pen.name}`);
  };

  const saveEditor = () => {
    if (!editing) return;
    const color = normalizeHexColor(editing.color);
    if (!color) {
      setNotice("颜色格式应为 #RRGGBB，例如 #142238");
      return;
    }
    const width = normalizePenWidth(editing.width);
    if (width == null) {
      setNotice("线宽需在 1–16 之间");
      return;
    }
    const name = editing.name.trim().slice(0, 16) || `${PEN_BOX_TOOL_LABELS[editing.tool]} ${width}`;
    if (editing.id) {
      const next = pens.map((p) =>
        p.id === editing.id ? { ...p, name, tool: editing.tool, color, width } : p,
      );
      commit(next, `已保存「${name}」`);
    } else {
      if (pens.length >= PEN_BOX_MAX) {
        setNotice(`笔盒最多 ${PEN_BOX_MAX} 支，请先删除不用的笔`);
        return;
      }
      const pen: PenBoxPen = { id: newPenId(), name, tool: editing.tool, color, width };
      commit([...pens, pen], `已加入「${name}」`);
    }
    setEditing(null);
  };

  const deleteEditorPen = () => {
    if (!editing?.id) return;
    const name = editing.name || "这支笔";
    commit(
      pens.filter((p) => p.id !== editing.id),
      `已删除「${name}」`,
    );
    setEditing(null);
  };

  return (
    <div
      data-testid="pen-box-panel"
      role="dialog"
      aria-label="笔盒"
      className="absolute left-[56px] top-3 z-40 flex max-h-[calc(100%-24px)] w-[268px] flex-col overflow-hidden rounded-xl border border-[rgba(20,34,56,0.12)] bg-[#FAF7F0] shadow-lift"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-2 border-b border-[rgba(20,34,56,0.08)] px-3 py-2.5">
        <img src={boxIcon} alt="" className="h-5 w-5 shrink-0" draggable={false} />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold leading-tight text-[#142238]">笔盒</div>
          <div className="text-[10px] leading-tight text-[#64748B]">
            收藏常用笔 · {pens.length}/{PEN_BOX_MAX}
          </div>
        </div>
        <button
          type="button"
          aria-label="关闭笔盒"
          title="关闭"
          onClick={onClose}
          className="nf-compact-btn grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[15px] leading-none text-[#475569] hover:bg-ink-900/[0.06]"
        >
          ×
        </button>
      </div>

      {editing ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3" data-testid="pen-box-editor">
          <label className="block">
            <span className="mb-1 block text-[10.5px] font-bold text-[#64748B]">名称</span>
            <input
              type="text"
              value={editing.name}
              maxLength={16}
              placeholder={`例如：${PEN_BOX_TOOL_LABELS[editing.tool]} ${editing.width}`}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              aria-label="笔的名称"
              className="h-8 w-full rounded-lg border border-[rgba(20,34,56,0.14)] bg-white px-2 text-[12.5px] text-[#142238] outline-none focus:border-[#3d5d82]"
            />
          </label>

          <div>
            <span className="mb-1 block text-[10.5px] font-bold text-[#64748B]">工具</span>
            <div className="grid grid-cols-3 gap-1.5">
              {PEN_BOX_TOOLS.map((tool) => {
                const selected = editing.tool === tool;
                return (
                  <button
                    key={tool}
                    type="button"
                    aria-pressed={selected}
                    title={PEN_BOX_TOOL_LABELS[tool]}
                    onClick={() => setEditing({ ...editing, tool })}
                    className={`flex h-[52px] flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] font-bold transition ${
                      selected
                        ? "border-ink-900 bg-ink-900 text-white"
                        : "border-[rgba(20,34,56,0.12)] bg-white text-[#475569] hover:bg-ink-900/[0.05]"
                    }`}
                  >
                    <img
                      src={PEN_BOX_TOOL_ICONS[tool]}
                      alt=""
                      className={`h-5 w-5 ${selected && tool !== "highlighter" ? "brightness-0 invert" : ""}`}
                      draggable={false}
                    />
                    {PEN_BOX_TOOL_LABELS[tool]}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-1 block text-[10.5px] font-bold text-[#64748B]">颜色</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {PEN_BOX_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  aria-label={`颜色 ${c}`}
                  aria-pressed={editing.color === c}
                  onClick={() => setEditing({ ...editing, color: c })}
                  className={`h-6 w-6 rounded-full transition ${
                    editing.color === c
                      ? "border-[3px] border-ink-900"
                      : "border border-black/15 hover:border-ink-900/35"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                type="color"
                aria-label="自定义颜色"
                value={normalizeHexColor(editing.color) ?? "#142238"}
                onChange={(e) => setEditing({ ...editing, color: e.target.value.toLowerCase() })}
                className="h-7 w-8 shrink-0 cursor-pointer rounded border border-[rgba(20,34,56,0.14)] bg-white p-0.5"
              />
              <input
                type="text"
                value={editing.color}
                maxLength={7}
                spellCheck={false}
                aria-label="颜色色值"
                onChange={(e) => setEditing({ ...editing, color: e.target.value.toLowerCase() })}
                className="h-7 min-w-0 flex-1 rounded-lg border border-[rgba(20,34,56,0.14)] bg-white px-2 font-mono text-[11.5px] text-[#334155] outline-none focus:border-[#3d5d82]"
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[10.5px] font-bold text-[#64748B]">线宽</span>
              <span className="font-mono text-[11px] font-bold text-[#142238]">{editing.width}</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {PEN_BOX_WIDTHS.map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={Math.abs(editing.width - w) < 0.01}
                  title={`线宽 ${w}`}
                  onClick={() => setEditing({ ...editing, width: w })}
                  className={`h-6 min-w-[26px] rounded-md border px-1 text-[10.5px] font-bold transition ${
                    Math.abs(editing.width - w) < 0.01
                      ? "border-ink-900 bg-ink-900 text-white"
                      : "border-[rgba(20,34,56,0.12)] bg-white text-[#475569] hover:bg-ink-900/[0.05]"
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
            <input
              type="range"
              min={1}
              max={16}
              step={0.5}
              value={editing.width}
              aria-label="自定义线宽"
              onChange={(e) => setEditing({ ...editing, width: Number(e.target.value) })}
              className="mt-1.5 h-4 w-full accent-[#142238]"
            />
          </div>

          <div className="mt-0.5 flex items-center gap-1.5">
            {editing.id && (
              <button
                type="button"
                onClick={deleteEditorPen}
                className="h-8 rounded-lg border border-[rgba(168,66,45,0.35)] bg-white px-2.5 text-[11.5px] font-bold text-[#a8422d] hover:bg-[rgba(168,66,45,0.06)]"
              >
                删除
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setNotice(null);
              }}
              className="ml-auto h-8 rounded-lg border border-[rgba(20,34,56,0.12)] bg-white px-3 text-[11.5px] font-bold text-[#475569] hover:bg-ink-900/[0.05]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={saveEditor}
              className="h-8 rounded-lg bg-ink-900 px-3.5 text-[11.5px] font-bold text-white shadow-sm hover:bg-ink-800"
            >
              保存
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {pens.length === 0 && (
              <div className="px-2 py-4 text-center text-[11.5px] leading-relaxed text-[#64748B]">
                笔盒是空的。点下方「新建」或「收藏当前笔」添加常用笔。
              </div>
            )}
            <div className="flex flex-col gap-1">
              {pens.map((pen) => {
                const active = activePen?.id === pen.id;
                return (
                  <div
                    key={pen.id}
                    data-testid="pen-box-item"
                    className={`flex items-center gap-1 rounded-lg border px-1.5 py-1 transition ${
                      active
                        ? "border-ink-900/25 bg-white ring-1 ring-ink-900/20"
                        : "border-transparent hover:bg-white/70"
                    }`}
                  >
                    <button
                      type="button"
                      title={`使用 ${pen.name}`}
                      aria-label={`使用 ${pen.name}`}
                      aria-pressed={active}
                      onClick={() => {
                        saveLastPen({ tool: pen.tool, color: pen.color, width: pen.width });
                        onPick(pen);
                      }}
                      className="nf-compact-btn flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left"
                    >
                      <PenStrokePreview pen={pen} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-bold leading-tight text-[#142238]">
                          {pen.name}
                        </span>
                        <span className="block truncate text-[10px] leading-tight text-[#64748B]">
                          {PEN_BOX_TOOL_LABELS[pen.tool]} · 线宽 {pen.width} · {pen.color}
                        </span>
                      </span>
                      {active && (
                        <span className="shrink-0 text-[11px] font-bold text-[#2F4F78]" aria-hidden="true">
                          ✓
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      title={`编辑 ${pen.name}`}
                      aria-label={`编辑 ${pen.name}`}
                      onClick={() => startEdit(pen)}
                      className="nf-compact-btn grid h-7 w-7 shrink-0 place-items-center rounded-md text-[12px] text-[#64748B] hover:bg-ink-900/[0.06] hover:text-[#142238]"
                    >
                      ✎
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="border-t border-[rgba(20,34,56,0.08)] p-2">
            {notice && (
              <div className="mb-1.5 px-1 text-[10.5px] leading-snug text-[#64748B]" data-testid="pen-box-notice">
                {notice}
              </div>
            )}
            <div className="flex gap-1.5">
              <button
                type="button"
                data-testid="pen-box-new"
                onClick={startCreate}
                className="nf-compact-btn h-8 flex-1 rounded-lg bg-ink-900 text-[11.5px] font-bold text-white shadow-sm hover:bg-ink-800"
              >
                ＋ 新建
              </button>
              <button
                type="button"
                data-testid="pen-box-collect"
                onClick={collectCurrent}
                title="把当前选中的工具、颜色、线宽收进笔盒"
                className="nf-compact-btn h-8 flex-1 rounded-lg border border-[rgba(20,34,56,0.14)] bg-white text-[11.5px] font-bold text-[#334155] hover:bg-ink-900/[0.05]"
              >
                收藏当前笔
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
