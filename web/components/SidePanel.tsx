"use client";

import { useEffect, useRef, useState } from "react";
import type { Editor } from "tldraw";
import { usePlacementCounts, useJumpToNode } from "@/lib/placement";
import { useCanvasUi, type PanelTab } from "./CanvasUiContext";
import { ExplorePane } from "./ExplorePane";
import { NodePane } from "./NodePane";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "explore", label: "Explore" },
  { id: "node", label: "Node" },
];

/**
 * The right-hand panel, always present: Explore (search and place nodes) and Node (read one node).
 * Sits beside the canvas as a flex sibling; the editor instance arrives from Tldraw's onMount.
 */
export function SidePanel({ editor }: { editor: Editor | null }) {
  const { tab, setTab, panelOpen, setPanelOpen, openNodeId } = useCanvasUi();
  const nodeScrollRef = useRef<HTMLDivElement>(null);
  // A newly opened node (e.g. from a link far down another node's page) starts at the top.
  useEffect(() => {
    nodeScrollRef.current?.scrollTo({ top: 0 });
  }, [openNodeId]);
  const placed = usePlacementCounts(editor);
  const jumpTo = useJumpToNode(editor);
  const searchRef = useRef<HTMLInputElement>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  // The panel width is the user's to set: drag its left edge. It is remembered per browser.
  const [width, setWidth] = useState(420);
  useEffect(() => {
    const saved = Number(localStorage.getItem("dg-panel-width"));
    if (saved >= 320 && saved <= 900) requestAnimationFrame(() => setWidth(saved));
  }, []);
  // Pointer capture keeps the drag going while the pointer is over the canvas, which would otherwise take the events.
  const drag = useRef<{ x: number; w: number } | null>(null);
  const clampWidth = (w: number) => Math.min(Math.max(w, 320), Math.min(900, window.innerWidth - 240));
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: width };
  };
  const moveResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current) setWidth(clampWidth(drag.current.w + (drag.current.x - e.clientX)));
  };
  const endResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const w = clampWidth(drag.current.w + (drag.current.x - e.clientX));
    drag.current = null;
    localStorage.setItem("dg-panel-width", String(w));
  };
  // Keyboard resize (#21): arrows move the edge (Shift for bigger steps), Home and End jump to the limits.
  const keyResize = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 80 : 20;
    const next =
      e.key === "ArrowLeft" ? width + step : e.key === "ArrowRight" ? width - step : e.key === "Home" ? 320 : e.key === "End" ? 900 : null;
    if (next === null) return;
    e.preventDefault();
    const w = clampWidth(next);
    setWidth(w);
    localStorage.setItem("dg-panel-width", String(w));
  };

  // "/" opens Explore and focuses the search box, unless the user is typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
      if (editor?.getEditingShapeId()) return;
      e.preventDefault();
      setPanelOpen(true);
      setTab("explore");
      requestAnimationFrame(() => searchRef.current?.focus());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editor, setPanelOpen, setTab]);

  if (!panelOpen) {
    return (
      <aside className="flex w-10 shrink-0 flex-col items-center gap-2 border-l border-[var(--dg-line)] bg-[var(--dg-bg)] py-2">
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          className="rounded px-2 py-1 text-sm text-[var(--dg-muted)] hover:bg-white"
          aria-label="Open the side panel"
          title="Open the side panel"
        >
          ‹
        </button>
      </aside>
    );
  }

  return (
    <aside style={{ width: `min(${width}px, 100vw)` }} className="relative flex shrink-0 flex-col overflow-x-hidden border-l border-[var(--dg-line)] bg-[var(--dg-bg)]">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the side panel"
        aria-valuenow={width}
        aria-valuemin={320}
        aria-valuemax={900}
        tabIndex={0}
        title="Drag to resize, or focus and use the arrow keys"
        onKeyDown={keyResize}
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        className="absolute inset-y-0 left-0 z-30 w-1.5 cursor-col-resize touch-none outline-none hover:bg-[var(--dg-accent)]/30 focus-visible:bg-[var(--dg-accent)]/50"
      />
      <div className="flex items-end border-b border-[var(--dg-line)] px-2" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 pb-2 pt-2.5 text-xs font-semibold uppercase tracking-wide ${
              tab === t.id ? "border-[var(--dg-ink)] text-[var(--dg-ink)]" : "border-transparent text-[var(--dg-muted)] hover:text-[var(--dg-ink)]"
            }`}
          >
            {t.label}
          </button>
        ))}
        <span className="flex-1" />
        <div className="flex items-center gap-1 pb-1.5">
          <span className="group relative">
            <button
              type="button"
              onClick={() => setInfoOpen(true)}
              className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--dg-line)] bg-white font-serif text-xs italic text-[var(--dg-muted)] hover:text-[var(--dg-ink)]"
              aria-label="How to use this board"
            >
              i
            </button>
            <span className="pointer-events-none absolute right-0 top-8 z-50 hidden w-[22rem] max-w-[90vw] rounded-lg border border-[var(--dg-line)] bg-white p-3 shadow-lg group-hover:block group-focus-within:block">
              <HowTo />
            </span>
          </span>
          <button
            type="button"
            onClick={() => setPanelOpen(false)}
            className="rounded px-2 py-0.5 text-sm text-[var(--dg-muted)] hover:bg-white"
            aria-label="Collapse the side panel"
            title="Collapse the side panel"
          >
            ›
          </button>
        </div>
      </div>

      {/* Explore stays mounted so its query and filters survive a trip to the Node tab. */}
      <div className={tab === "explore" ? "flex min-h-0 flex-1 flex-col" : "hidden"} role="tabpanel">
        <ExplorePane ref={searchRef} editor={editor} placed={placed} jumpTo={jumpTo} />
      </div>
      {tab === "node" && (
        <div ref={nodeScrollRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3" role="tabpanel">
          <NodePane editor={editor} placed={placed} jumpTo={jumpTo} />
        </div>
      )}

      {infoOpen && <InfoModal onClose={() => setInfoOpen(false)} />}
    </aside>
  );
}

const HOW_TO = [
  "Drag Questions, Claims, Evidence and Caveats from the Explore tab onto the canvas, then move them around.",
  "Make a new node: type a title in Explore and pick a type, or right-click the canvas and choose New node here. To turn a sticky, text box, labelled shape or image into a node, right-click it and choose Convert to node. Double-click a node you made (or click its Edit) to rename it on the card; its free text, type and status are in the Node tab.",
  "Write into a node: open it and use the Node tab. A node you made has a Text box under its title, and what you type shows on its card. An imported node has an Edit button there, so you can reword its title and text for this canvas; Revert to imported puts the original back.",
  "Link nodes with the arrow tool in the bottom menu. The same menu has buttons for panning, drawing, erasing, text and sticky notes.",
  "Zoom in and out with your mouse or trackpad. Claim a corner of the canvas for your group’s work.",
  "To change colors, lines, borders and size, use the scribble-shaped square button at the far right of the menu.",
  "Organize the graph in levels. Claims answer Questions. Evidence supports or refutes Claims. Caveats are limits that qualify Evidence.",
];

function HowTo() {
  return (
    <ol className="list-decimal space-y-2 pl-5 text-sm leading-snug">
      {HOW_TO.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ol>
  );
}

function InfoModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dg-info-title"
        className="w-full max-w-lg rounded-xl border border-[var(--dg-line)] bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="dg-info-title" className="text-base font-semibold">
            How to use this board
          </h2>
          <button type="button" onClick={onClose} className="rounded px-2 text-[var(--dg-muted)] hover:bg-[var(--dg-bg)]" aria-label="Close">
            ✕
          </button>
        </div>
        <div className="mt-3">
          <HowTo />
        </div>
      </div>
    </div>
  );
}
