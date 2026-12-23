"use client";

import { forwardRef, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Editor } from "tldraw";
import type { GraphNode, GraphNodeType } from "@dg/shared";
import { searchNodes } from "@/lib/graph";
import { addNodeShape, addNodeShapes } from "@/lib/canvas";
import { createDraftNode } from "@/lib/drafts";
import { canvasNodeTypes } from "@/lib/nodeTypes";
import { cardColors } from "@/lib/cardColors";
import { useGraph } from "./GraphProvider";
import { NodeListBar } from "./NodeListBar";
import { useCanvasUi } from "./CanvasUiContext";
import { PlacedBadge, TypePill } from "./PanelBits";
import { QUALITY_FILTERS, qualityOf } from "@/lib/quality";

type Placement = "all" | "on" | "off";

/** Pixels the pointer must travel before a press on a row becomes a drag (a shorter press is a click). */
const DRAG_THRESHOLD = 8;

/** The Explore tab: search, filter by type, task, and placement, then drag or add nodes to the canvas. */
export const ExplorePane = forwardRef<HTMLInputElement, {
  editor: Editor | null;
  placed: Map<string, number>;
  jumpTo: (nodeId: string) => void;
}>(function ExplorePane({ editor, placed, jumpTo }, inputRef) {
  const { index, error } = useGraph();
  const { openNode } = useCanvasUi();
  const [query, setQuery] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [tasks, setTasks] = useState<string[]>([]);
  const [onOff, setOnOff] = useState<("on" | "off")[]>([]);
  // Both ticked, or neither, means no placement filter.
  const placement: Placement = onOff.length === 1 ? onOff[0] : "all";
  const [qf, setQf] = useState<string[]>([]);
  const match = useMemo(() => {
    const active = QUALITY_FILTERS.filter((f) => qf.includes(f.id));
    if (!active.length) return null;
    return (n: GraphNode) => {
      const q = qualityOf(n);
      return Boolean(q && active.every((f) => f.test(q)));
    };
  }, [qf]);

  const placedIds = useMemo(() => new Set(placed.keys()), [placed]);
  const result = useMemo(
    () =>
      index
        ? searchNodes(index, {
            query,
            type: null,
            types,
            task: null,
            tasks,
            placed: placement === "all" ? null : { ids: placedIds, want: placement === "on" },
            match,
          })
        : { total: 0, nodes: [] },
    [index, query, types, tasks, placement, placedIds, match],
  );

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  // A selection the filters hide is dropped, so "Add N" always adds what the list shows (#20).
  const [shown, setShown] = useState(result.nodes);
  if (shown !== result.nodes) {
    setShown(result.nodes);
    const ids = new Set(result.nodes.map((n) => n.id));
    if ([...selected].some((id) => !ids.has(id))) setSelected(new Set([...selected].filter((id) => ids.has(id))));
  }
  // Shift-click toggles a row; shift-click after an earlier click selects the whole range between them.
  const shiftSelect = (id: string, range: boolean) => {
    const ids = result.nodes.map((x) => x.id);
    const from = anchor.current;
    setSelected((prev) => {
      const next = new Set(prev);
      const a = from ? ids.indexOf(from) : -1;
      const b = ids.indexOf(id);
      if (range && a >= 0 && b >= 0) {
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(ids[i]);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchor.current = id;
  };
  const picked = result.nodes.filter((n) => selected.has(n.id));
  const addPicked = () => {
    if (!index || !editor) return;
    void addNodeShapes(editor, index, picked);
    setSelected(new Set());
    anchor.current = null;
  };

  const drag = useRowDrag(editor, (n, at) => index && editor && addNodeShape(editor, index, n, { at }));
  const newTypes = useMemo(() => canvasNodeTypes(index), [index]);
  // A node the graph doesn't have yet: made on the canvas, titled with whatever is in the search box.
  const newNode = (t: GraphNodeType) => {
    if (!editor) return;
    const { nodeId } = createDraftNode(editor, t, { title: query });
    setQuery("");
    openNode(nodeId);
  };

  if (!index) return <p className="text-sm text-[var(--dg-muted)]">{error ? `Graph failed to load: ${error}` : "Loading graph…"}</p>;

  const filtered = Boolean(query || types.length || tasks.length || onOff.length || qf.length);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-[var(--dg-line)] px-4 pb-3 pt-3">
        <NodeListBar editor={editor} />
        <div className="flex items-center gap-1 rounded-lg border border-[var(--dg-line)] bg-white px-2 focus-within:border-[var(--dg-accent)]">
          <span className="text-[var(--dg-muted)]" aria-hidden>
            ⌕
          </span>
          <input
            ref={inputRef}
            value={query}
            placeholder={`Search ${index.data.nodes.length} nodes  ( / )`}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") (e.target as HTMLInputElement).blur();
            }}
            className="h-9 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--dg-muted)]"
            aria-label="Search nodes"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} className="px-1 text-[var(--dg-muted)]" aria-label="Clear search">
              ✕
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <FilterMenu
            label="Type"
            options={index.data.nodeTypes.map((t) => ({ key: t.id, label: t.label }))}
            selected={types}
            onToggle={(k) => setTypes(types.includes(k) ? types.filter((x) => x !== k) : [...types, k])}
            onClear={() => setTypes([])}
          />
          <FilterMenu
            label="Trust signals"
            options={QUALITY_FILTERS.map((f) => ({ key: f.id, label: f.label, title: f.title }))}
            selected={qf}
            onToggle={(k) => setQf(qf.includes(k) ? qf.filter((x) => x !== k) : [...qf, k])}
            onClear={() => setQf([])}
          />
          <FilterMenu
            label="Task"
            options={(index.data.tasks ?? []).map((t) => ({ key: t.id, label: `${t.label} (${t.count})` }))}
            selected={tasks}
            onToggle={(k) => setTasks(tasks.includes(k) ? tasks.filter((x) => x !== k) : [...tasks, k])}
            onClear={() => setTasks([])}
          />
          <div className="flex items-center overflow-hidden rounded-full border border-[var(--dg-line)] bg-white text-xs font-semibold" role="group" aria-label="On or off canvas">
            <span className="px-3 py-1 text-[var(--dg-muted)]">Canvas</span>
            {(["on", "off"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={onOff.includes(v)}
                title={v === "on" ? "Only nodes already on the canvas" : "Only nodes not on the canvas yet"}
                onClick={() => setOnOff(onOff.includes(v) ? [] : [v])}
                className={`border-l border-[var(--dg-line)] px-2.5 py-1 ${
                  onOff.includes(v) ? "bg-[var(--dg-ink)] text-white" : "text-[var(--dg-muted)] hover:bg-[var(--dg-bg)]"
                }`}
              >
                {v === "on" ? "On" : "Off"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-[var(--dg-muted)]">
          <span>
            {result.total} {result.total === 1 ? "node" : "nodes"}
            {result.total > result.nodes.length && ` · showing ${result.nodes.length}`}
          </span>
          {filtered && (
            <button
              type="button"
              className="underline"
              onClick={() => {
                setQuery("");
                setTypes([]);
                setTasks([]);
                setOnOff([]);
                setQf([]);
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          <span className="mr-0.5 min-w-0 truncate text-[var(--dg-muted)]" title={query.trim() || undefined}>
            {query.trim() ? <>New “{query.trim().length > 32 ? `${query.trim().slice(0, 32)}…` : query.trim()}” as</> : "New node:"}
          </span>
          {newTypes.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => newNode(t)}
              disabled={!editor}
              className="rounded-full border border-dashed px-2 py-px font-medium hover:bg-white"
              style={{ borderColor: t.color, color: t.color }}
              title={`Make a new ${t.label} on the canvas${query.trim() ? `, titled with your search` : ""}. It is stored in this canvas only.`}
            >
              + {t.label}
            </button>
          ))}
        </div>
      </div>

      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-4 py-3">
        {result.nodes.length === 0 && index.data.nodes.length > 0 && <li className="text-sm text-[var(--dg-muted)]">No matching nodes.</li>}
        {result.nodes.map((n) => {
          const t = index.typesById.get(n.type);
          const count = placed.get(n.id) ?? 0;
          return (
            <li
              key={n.id}
              onPointerDown={(e) => {
                if (e.shiftKey) {
                  e.preventDefault();
                  shiftSelect(n.id, anchor.current !== null && selected.size > 0 && !selected.has(n.id));
                  return;
                }
                drag.onPointerDown(e, n, t?.color ?? "#374151");
              }}
              className={`flex cursor-grab items-start gap-2 rounded-md border px-2 py-1.5 active:cursor-grabbing ${
                selected.has(n.id) ? "border-[var(--dg-accent)] bg-[var(--dg-bg)]" : "border-[var(--dg-line)] bg-white hover:border-[#cfcabd]"
              }`}
              title="Drag onto the canvas, click to read, shift-click to select several"
            >
              <TypePill label={t?.prefix ?? n.type} color={t?.color ?? "#374151"} small />
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={(e) => !e.shiftKey && !drag.justDragged() && openNode(n.id)}
                  className="block text-left text-xs leading-snug hover:underline"
                >
                  {n.label}
                </button>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[11px] text-[var(--dg-muted)]">
                  <span>{n.id}</span>
                  {n.type !== "SRC" && typeof n.extras.citekey === "string" && <span className="truncate">· @{n.extras.citekey}</span>}
                  <PlacedBadge count={count} onJump={() => jumpTo(n.id)} />
                </div>
              </div>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => editor && addNodeShape(editor, index, n)}
                className="shrink-0 rounded border border-[var(--dg-line)] px-1.5 text-xs text-[var(--dg-muted)] hover:bg-[var(--dg-bg)]"
                title={count ? "Add another copy to the canvas" : "Add to the canvas"}
              >
                +
              </button>
            </li>
          );
        })}
      </ul>
      {picked.length > 0 && (
        <div className="flex items-center gap-2 border-t border-[var(--dg-line)] bg-white px-4 py-2 text-xs">
          <button type="button" onClick={addPicked} className="rounded-full bg-[var(--dg-ink)] px-3 py-1 font-semibold text-white">
            Add {picked.length} to canvas
          </button>
          <button type="button" onClick={() => setSelected(new Set())} className="font-semibold text-[var(--dg-accent)] hover:underline">
            Clear
          </button>
        </div>
      )}
      <DragGhost state={drag.ghost} />
    </div>
  );
});

const MENU_W = 256;
const MENU_INSET = 8;

/** A multi-select dropdown pill: the same control the LIVES graph page uses for Trust signals and Evaluative task. */
function FilterMenu({
  label,
  options,
  selected,
  onToggle,
  onClear,
}: {
  label: string;
  options: { key: string; label: string; title?: string }[];
  selected: string[];
  onToggle: (key: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Where the menu sits: it must stay inside the side panel, which hides sideways overflow (#19).
  const [place, setPlace] = useState({ left: 0, width: MENU_W });
  const ref = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const pill = ref.current?.getBoundingClientRect();
    const panel = ref.current?.closest("aside")?.getBoundingClientRect();
    if (!open && pill && panel) {
      const width = Math.min(MENU_W, panel.width - 2 * MENU_INSET);
      // Shift left just enough to end inside the panel, but never past its left edge.
      const shift = Math.min(0, panel.right - MENU_INSET - (pill.left + width));
      setPlace({ left: Math.max(shift, panel.left + MENU_INSET - pill.left), width });
    }
    setOpen((o) => !o);
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
          selected.length ? "border-[var(--dg-ink)] bg-[var(--dg-ink)] text-white" : "border-[var(--dg-line)] bg-white text-[var(--dg-muted)] hover:bg-[var(--dg-bg)]"
        }`}
      >
        {label}
        {selected.length > 0 && <span>{selected.length}</span>}
        <span aria-hidden className="text-[0.6rem]">▾</span>
      </button>
      {open && (
        <div
          style={{ left: place.left, width: place.width }}
          className={`absolute z-20 mt-1 max-h-80 overflow-y-auto rounded-md border border-[var(--dg-line)] bg-white p-2 shadow-md`}
        >
          {selected.length > 0 && (
            <button type="button" onClick={onClear} className="mb-1.5 text-xs font-semibold text-[var(--dg-accent)] hover:underline">
              Clear ({selected.length})
            </button>
          )}
          <ul className="space-y-0.5">
            {options.map((o) => (
              <li key={o.key}>
                <label title={o.title} className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 text-xs hover:bg-[var(--dg-bg)]">
                  <input type="checkbox" checked={selected.includes(o.key)} onChange={() => onToggle(o.key)} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{o.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

interface Ghost {
  node: GraphNode;
  color: string;
  x: number;
  y: number;
  overCanvas: boolean;
}

/**
 * Drag a list row onto the canvas. Adapted from the Roam Discourse Graph plugin's canvas
 * clipboard: idle → pointing (pressed, not yet moved) → dragging (moved past the threshold);
 * releasing over the canvas places the node centred on the drop point. Escape cancels.
 */
function useRowDrag(editor: Editor | null, drop: (node: GraphNode, at: { x: number; y: number }) => void) {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const dragged = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  const overCanvas = (x: number, y: number) => {
    if (!editor) return false;
    const b = editor.getViewportScreenBounds();
    return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
  };

  const onPointerDown = (e: ReactPointerEvent, node: GraphNode, color: string) => {
    if (e.button !== 0 || !editor) return;
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    dragged.current = false;

    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD) return;
      dragging = true;
      ev.preventDefault();
      setGhost({ node, color, x: ev.clientX, y: ev.clientY, overCanvas: overCanvas(ev.clientX, ev.clientY) });
    };
    const up = (ev: PointerEvent) => {
      if (dragging) {
        dragged.current = true;
        setTimeout(() => (dragged.current = false), 0);
        if (overCanvas(ev.clientX, ev.clientY)) drop(node, editor.screenToPage({ x: ev.clientX, y: ev.clientY }));
      }
      end();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") end();
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key);
      document.body.style.removeProperty("user-select");
      setGhost(null);
      cleanup.current = null;
    };
    cleanup.current?.();
    cleanup.current = end;
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
  };

  return { ghost, onPointerDown, justDragged: () => dragged.current };
}

function DragGhost({ state }: { state: Ghost | null }) {
  if (!state) return null;
  const { fill, ink } = cardColors(state.color);
  return (
    <div
      className="pointer-events-none fixed z-[1000] w-56 rounded-[14px] px-2.5 py-2 text-xs font-medium shadow-lg"
      style={{
        left: state.x - 112,
        top: state.y - 18,
        background: fill,
        color: ink,
        opacity: state.overCanvas ? 0.95 : 0.6,
      }}
    >
      <TypePill label={state.node.id} color={state.color} small />
      <div className="mt-1 line-clamp-3 leading-snug">{state.node.label}</div>
    </div>
  );
}
