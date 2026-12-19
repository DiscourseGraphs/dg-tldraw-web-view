"use client";

import { Fragment, useMemo, useState, type MouseEvent } from "react";
import type { Editor } from "tldraw";
import { isDraftNodeId, type GraphNode } from "@dg/shared";
import { linkedNodes } from "@/lib/graph";
import { COLLAPSED_SECTIONS, renderMarkdown } from "@/lib/markdown";
import { addNodeShapeNextTo, showNodeOnCanvas } from "@/lib/canvas";
import { clearNodeEdit, setNodeEdit, useNodeEdits } from "@/lib/nodeEdits";
import { useGraph } from "./GraphProvider";
import { useCanvasUi } from "./CanvasUiContext";
import { panelButtonClass, PlacedBadge, TextField, TypePill } from "./PanelBits";
import { QualityPanel } from "./QualityPanel";
import { DraftPane } from "./DraftPane";

/** The Node tab: one node's text, links, and metadata. */
export function NodePane({
  editor,
  placed,
  jumpTo,
}: {
  editor: Editor | null;
  placed: Map<string, number>;
  jumpTo: (nodeId: string) => void;
}) {
  const { index, baseIndex } = useGraph();
  const { openNodeId, openNode, setTab } = useCanvasUi();
  const node = openNodeId && index ? index.nodesById.get(openNodeId) : undefined;
  // Edits to an imported node are kept in the room, not written back to the list it came from.
  const edits = useNodeEdits(editor);
  const edit = openNodeId ? edits[openNodeId] : undefined;
  const imported = openNodeId && baseIndex ? baseIndex.nodesById.get(openNodeId) : undefined;
  // Which node's text is open for editing: opening another node closes the editor again.
  const [editingFor, setEditingFor] = useState<string | null>(null);
  const editingText = Boolean(openNodeId) && editingFor === openNodeId;

  const html = useMemo(() => (node ? renderMarkdown(node.content, index, { collapse: COLLAPSED_SECTIONS }) : ""), [node, index]);
  const groups = useMemo(() => (node && index ? linkedNodes(index, node.id) : []), [node, index]);
  // Ratings are paper-level, so a source shows them from one of its EVDs (they all carry the same tags).
  const qualityFrom = useMemo(() => {
    if (!node || !index) return undefined;
    if (node.type === "EVD") return node;
    if (node.type !== "SRC") return undefined;
    const key = node.extras.citekey;
    return key ? [...index.nodesById.values()].find((n) => n.type === "EVD" && n.extras.citekey === key) : undefined;
  }, [node, index]);

  if (!index) return <p className="text-sm text-[var(--dg-muted)]">Loading graph…</p>;
  if (!openNodeId)
    return (
      <p className="text-sm text-[var(--dg-muted)]">
        No node open. Click <b>Open</b> on a card, or pick a node in{" "}
        <button type="button" className="underline" onClick={() => setTab("explore")}>
          Explore
        </button>
        .
      </p>
    );
  if (isDraftNodeId(openNodeId)) return <DraftPane key={openNodeId} editor={editor} index={index} nodeId={openNodeId} />;
  if (!node)
    return (
      <p className="text-sm text-[var(--dg-muted)]">
        Node <code>{openNodeId}</code> is not in the imported node store.
      </p>
    );

  const type = index.typesById.get(node.type);
  const onContentClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest("a[data-node-id]") as HTMLAnchorElement | null;
    if (a) {
      e.preventDefault();
      openNode(a.dataset.nodeId!);
    }
  };
  const addNextTo = (n: GraphNode) => editor && addNodeShapeNextTo(editor, index, n, node.id);

  return (
    <>
      <div className="flex items-center gap-2">
        <TypePill label={type?.label ?? node.type} color={type?.color ?? "#374151"} />
        <span className="text-xs text-[var(--dg-muted)]">{node.id}</span>
        {node.status && <span className="text-xs text-[var(--dg-muted)]">· {node.status}</span>}
        {edit && (
          <span className="text-xs text-[var(--dg-accent)]" title={`Edited on this canvas${edit.editedBy ? ` by ${edit.editedBy}` : ""}`}>
            · edited here
          </span>
        )}
      </div>

      {editingText && editor && imported ? (
        <>
          <TextField
            id="dg-node-title"
            label="Title"
            saved={node.label}
            onCommit={(next) => setNodeEdit(editor, imported, { title: next })}
            rows={3}
            collapseWhitespace
            autoFocus
            placeholder={imported.label}
          />
          <TextField
            id="dg-node-content"
            label="Text"
            saved={node.content}
            onCommit={(next) => setNodeEdit(editor, imported, { content: next })}
            rows={14}
            multiline
            placeholder="What this node says…"
            hint="Markdown, as in the imported list. Kept on this canvas: the list itself is not changed."
          />
        </>
      ) : (
        <>
          <h2 className="mt-2 text-base font-semibold leading-snug [overflow-wrap:anywhere]">{node.label}</h2>
          {node.label !== node.title && node.type !== "SRC" && (
            <p className="mt-1 text-xs text-[var(--dg-muted)]">Short title: {node.title}</p>
          )}
        </>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => editor && showNodeOnCanvas(editor, index, node, null)}
          className={panelButtonClass}
          title={placed.get(node.id) ? "Jump to its card" : "Place it on the canvas"}
        >
          Show on canvas
        </button>
        {(placed.get(node.id) ?? 0) > 0 && (
          <button type="button" onClick={() => editor && addNextTo(node)} className={panelButtonClass}>
            Add another copy
          </button>
        )}
        {editor && imported && (
          <button
            type="button"
            onClick={() => setEditingFor(editingText ? null : node.id)}
            className={panelButtonClass}
            title={
              editingText
                ? "Back to the formatted text"
                : "Change this node's title and text for this canvas (the imported list is left alone)"
            }
          >
            {editingText ? "Done" : "Edit"}
          </button>
        )}
        {editor && edit && (
          <button
            type="button"
            onClick={() => clearNodeEdit(editor, node.id)}
            className={panelButtonClass}
            title="Drop this canvas's changes and show the imported title and text again"
          >
            Revert to imported
          </button>
        )}
        {node.url && (
          <a
            href={node.url}
            target="_blank"
            rel="noopener noreferrer"
            className={panelButtonClass}
          >
            Open source page ↗
          </a>
        )}
        <PlacedBadge count={placed.get(node.id) ?? 0} onJump={() => jumpTo(node.id)} />
      </div>

      {qualityFrom && <QualityPanel key={qualityFrom.id} node={qualityFrom} liveUrl={node.url ?? undefined} />}

      {!editingText && <div className="dg-prose mt-4" onClick={onContentClick} dangerouslySetInnerHTML={{ __html: html }} />}

      {groups.length > 0 && (
        <section className="mt-6 border-t border-[var(--dg-line)] pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--dg-muted)]">Linked nodes</h3>
          {groups.map((g) => (
            <div key={g.label} className="mt-3">
              <div className="text-xs font-medium text-[var(--dg-muted)]">{g.label}</div>
              <ul className="mt-1 space-y-1">
                {g.nodes.map((n) => {
                  const t = index.typesById.get(n.type);
                  return (
                    <li key={n.id} className="flex items-start gap-2 rounded-md border border-[var(--dg-line)] bg-white px-2 py-1.5">
                      <TypePill label={t?.prefix ?? n.type} color={t?.color ?? "#374151"} small />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => openNode(n.id)}
                          className="text-left text-xs leading-snug hover:underline"
                          title="Open in the side panel"
                        >
                          {n.label}
                        </button>
                        <PlacedBadge count={placed.get(n.id) ?? 0} onJump={() => jumpTo(n.id)} />
                      </div>
                      <button
                        type="button"
                        onClick={() => addNextTo(n)}
                        className="shrink-0 rounded border border-[var(--dg-line)] px-1.5 text-xs text-[var(--dg-muted)] hover:bg-[var(--dg-bg)]"
                        title="Place a card next to this node's card"
                      >
                        + canvas
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      )}

      <Meta node={node} />
    </>
  );
}

function Meta({ node }: { node: GraphNode }) {
  const extras = Object.entries(node.extras).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length));
  const hasAny = node.created || node.modified || node.creator || node.tags.length || extras.length;
  if (!hasAny) return null;
  return (
    <details className="dg-fold mt-6 border-t border-[var(--dg-line)] pt-4 text-xs text-[var(--dg-muted)]">
      <summary className="font-semibold uppercase tracking-wide">Metadata</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {node.creator && (<><dt>Creator</dt><dd>{node.creator}</dd></>)}
        {node.created && (<><dt>Created</dt><dd>{node.created.slice(0, 10)}</dd></>)}
        {node.modified && (<><dt>Modified</dt><dd>{node.modified.slice(0, 10)}</dd></>)}
        {extras.map(([k, v]) => (
          <Fragment key={k}>
            <dt className="truncate">{k}</dt>
            <dd className="break-words">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd>
          </Fragment>
        ))}
      </dl>
      {node.tags.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {node.tags.map((t) => (
            <span key={t} className="rounded bg-white px-1.5 py-0.5 text-[11px]">{t}</span>
          ))}
        </div>
      )}
    </details>
  );
}
