"use client";

import { useEffect, useRef } from "react";
import {
  DefaultContextMenu,
  DefaultContextMenuContent,
  DefaultMainMenu,
  DefaultMainMenuContent,
  TldrawUiMenuGroup,
  TldrawUiMenuItem,
  useEditor,
  useToasts,
  useValue,
  type TLPageId,
  type TLUiContextMenuProps,
} from "tldraw";
import { addEmptySubpage, enterPage, lineage, makeSubpageFromSelection, renameSubpage, selectedPortal } from "@/lib/subpages";
import { exportBoard, importBoard } from "@/lib/boardFile";
import { setSubpageGrammar } from "./SubpageShapeUtil";
import { useGraph } from "./GraphProvider";
import { NodeMenuItems } from "./NodeMenu";
import { canvasNodeTypes } from "@/lib/nodeTypes";

/**
 * Where you are in the nesting: a back button and the lineage, root first. Shown only below the
 * root. Renders in tldraw's TopPanel slot (screen-fixed chrome, not a shape).
 */
export function SubpageBreadcrumb() {
  const editor = useEditor();
  const { index } = useGraph();
  useEffect(() => setSubpageGrammar(canvasNodeTypes(index)), [index]);
  const chain = useValue("dg-breadcrumb", () => lineage(editor).map((p) => ({ id: p.id, name: p.name })), [editor]);
  if (chain.length <= 1) return null;
  const parent = chain[chain.length - 2];
  const go = (id: TLPageId) => enterPage(editor, id, { fit: "if-lost" });

  return (
    <nav
      aria-label="Sub-canvas path"
      style={{
        pointerEvents: "all",
        display: "flex",
        alignItems: "center",
        gap: 8,
        margin: "8px auto 0",
        padding: "5px 10px",
        background: "rgba(255,255,255,0.96)",
        border: "1px solid #e3e5e9",
        borderRadius: 9,
        boxShadow: "0 1px 6px rgba(20,20,40,0.10)",
        font: "13px var(--tl-font-sans, Inter, system-ui, sans-serif)",
        maxWidth: "min(70vw, 900px)",
        overflow: "hidden",
      }}
    >
      <button
        type="button"
        onClick={() => go(parent.id)}
        title={`Back to ${parent.name}`}
        style={{ border: "1px solid #dfe1e6", background: "#f7f8fa", borderRadius: 7, padding: "3px 9px", cursor: "pointer", font: "inherit", fontWeight: 600, color: "#3a3d42", whiteSpace: "nowrap" }}
      >
        ← Back
      </button>
      <ol style={{ display: "flex", alignItems: "center", gap: 6, listStyle: "none", margin: 0, padding: 0, overflow: "hidden" }}>
        {chain.map((p, i) => {
          const last = i === chain.length - 1;
          return (
            <li key={p.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              {i > 0 ? <span style={{ color: "#b9bdc4" }}>▸</span> : null}
              <button
                type="button"
                aria-current={last ? "page" : undefined}
                disabled={last}
                onClick={() => go(p.id)}
                style={{
                  border: "none",
                  background: "transparent",
                  padding: "2px 4px",
                  font: "inherit",
                  cursor: last ? "default" : "pointer",
                  color: last ? "#1d1d1f" : "#5b6bd6",
                  fontWeight: last ? 600 : 500,
                  maxWidth: 220,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {p.name}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Right-click menu: tldraw's own items, plus the discourse-node and sub-canvas actions. */
export function SubpageContextMenu(props: TLUiContextMenuProps) {
  const editor = useEditor();
  const toasts = useToasts();
  const hasSelection = useValue("dg-has-selection", () => editor.getSelectedShapeIds().length > 0, [editor]);
  const portal = useValue("dg-selected-portal", () => selectedPortal(editor), [editor]);
  const guard = (fn: () => void) => () => {
    try {
      fn();
    } catch (e) {
      toasts.addToast({ title: "Sub-canvas", description: e instanceof Error ? e.message : String(e), severity: "error" });
    }
  };
  return (
    <DefaultContextMenu {...props}>
      <NodeMenuItems />
      <TldrawUiMenuGroup id="dg-subpages">
        {portal ? (
          <>
            <TldrawUiMenuItem id="dg-open-subpage" label="Open sub-canvas" onSelect={() => enterPage(editor, portal.props.targetPageId as TLPageId)} />
            <TldrawUiMenuItem
              id="dg-rename-subpage"
              label="Rename sub-canvas…"
              onSelect={() => {
                const name = window.prompt("Sub-canvas name", portal.props.title || editor.getPage(portal.props.targetPageId as TLPageId)?.name || "");
                if (name) renameSubpage(editor, portal, name);
              }}
            />
          </>
        ) : null}
        {hasSelection ? (
          <TldrawUiMenuItem id="dg-make-subpage" label="Make sub-canvas from selection" onSelect={guard(() => makeSubpageFromSelection(editor))} />
        ) : (
          <TldrawUiMenuItem id="dg-add-subpage" label="Add sub-canvas here" onSelect={guard(() => addEmptySubpage(editor, editor.inputs.currentPagePoint))} />
        )}
      </TldrawUiMenuGroup>
      <DefaultContextMenuContent />
    </DefaultContextMenu>
  );
}

/** Main menu: tldraw's own items, plus whole-board import and export. */
export function BoardMainMenu() {
  const editor = useEditor();
  const toasts = useToasts();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <DefaultMainMenu>
        <TldrawUiMenuGroup id="dg-board-file">
          <TldrawUiMenuItem id="dg-import-board" label="Import board (.tldr)…" readonlyOk={false} onSelect={() => input.current?.click()} />
          <TldrawUiMenuItem
            id="dg-export-board"
            label="Download board (.tldr)"
            readonlyOk
            onSelect={() => {
              exportBoard(editor).catch((e) => {
                toasts.addToast({ title: "Download failed", description: String(e), severity: "error" });
              });
            }}
          />
        </TldrawUiMenuGroup>
        <DefaultMainMenuContent />
      </DefaultMainMenu>
      <input
        ref={input}
        type="file"
        accept=".tldr,application/json"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          const progress = toasts.addToast({ title: "Importing board", description: file.name, keepOpen: true });
          try {
            const s = await importBoard(editor, file);
            toasts.removeToast(progress);
            toasts.addToast({ title: "Board imported", description: `${s.pages} pages, ${s.shapes} shapes, ${s.assets} images uploaded.`, severity: "success" });
          } catch (err) {
            toasts.removeToast(progress);
            toasts.addToast({ title: "Import failed", description: err instanceof Error ? err.message : String(err), severity: "error", keepOpen: true });
          }
        }}
      />
    </>
  );
}
