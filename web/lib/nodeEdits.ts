import { useValue, type Editor } from "tldraw";
import type { GraphData, GraphNode } from "@dg/shared";

/*
 * Edits to an imported node, made on the canvas.
 *
 * A room's node list is a snapshot someone imported (write once, on the sync worker), so the canvas
 * cannot write back to it. Instead an edited title or text is kept as an override in the room's
 * document meta, beside the pointer to the list itself: everyone in the room sees it, it travels
 * with the room, and "Revert to imported" drops it and the original comes back. Nodes made on the
 * canvas need none of this — a draft's own text lives in its shape (web/lib/drafts.ts).
 */

const META_KEY = "dgNodeEdits";

export interface NodeEdit {
  /** Set when the title was changed; absent means "keep the imported one". */
  title?: string;
  /** Set when the text was changed. Markdown, like the imported text. */
  content?: string;
  editedAt: string;
  editedBy?: string | null;
}

export type NodeEdits = Record<string, NodeEdit>;

/** One shared empty value, so an unedited room doesn't re-render on every read. */
const NONE: NodeEdits = {};

export function readNodeEdits(editor: Editor): NodeEdits {
  // Document meta is plain JSON that anyone in the room can have written, so it is read loosely.
  const raw: unknown = editor.getDocumentSettings().meta[META_KEY];
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as NodeEdits) : NONE;
}

/** The room's edits, kept current as other people in the room make them. */
export function useNodeEdits(editor: Editor | null): NodeEdits {
  return useValue("dg node edits", () => (editor ? readNodeEdits(editor) : NONE), [editor]);
}

function writeNodeEdits(editor: Editor, edits: NodeEdits) {
  const meta = { ...editor.getDocumentSettings().meta };
  if (Object.keys(edits).length) meta[META_KEY] = edits as unknown as (typeof meta)[string];
  else delete meta[META_KEY];
  // Like the room's node list: a document-settings change, which tldraw's undo does not cover.
  editor.run(() => editor.updateDocumentSettings({ meta }), { history: "ignore" });
}

/**
 * Override an imported node's title or text for this room. Passing the imported value back (or an
 * empty title) drops that field again; when nothing is left overridden the node goes back to the
 * list's own text.
 */
export function setNodeEdit(editor: Editor, node: GraphNode, change: { title?: string; content?: string }) {
  const edits = readNodeEdits(editor);
  const next: NodeEdit = { ...edits[node.id], editedAt: new Date().toISOString(), editedBy: userName(editor) };
  if (change.title !== undefined) {
    if (change.title && change.title !== node.label) next.title = change.title;
    else delete next.title;
  }
  if (change.content !== undefined) {
    if (change.content !== node.content) next.content = change.content;
    else delete next.content;
  }
  const rest = { ...edits };
  if (next.title === undefined && next.content === undefined) delete rest[node.id];
  else rest[node.id] = next;
  writeNodeEdits(editor, rest);
}

/** Drop every override on one node: it goes back to what the imported list says. */
export function clearNodeEdit(editor: Editor, nodeId: string) {
  const edits = readNodeEdits(editor);
  if (!edits[nodeId]) return;
  const rest = { ...edits };
  delete rest[nodeId];
  writeNodeEdits(editor, rest);
}

function userName(editor: Editor): string | null {
  const name = editor.user.getName();
  return name && name !== "New user" ? name : null;
}

/**
 * The node list as this room sees it: the imported nodes, with the room's edits laid over them.
 * An edited title replaces both `label` (what cards and lists show) and `title`.
 */
export function applyNodeEdits(data: GraphData, edits: NodeEdits): GraphData {
  const ids = Object.keys(edits);
  if (!ids.length) return data;
  const byId = new Set(ids);
  let changed = false;
  const nodes = data.nodes.map((n) => {
    const edit = byId.has(n.id) ? edits[n.id] : undefined;
    if (!edit || (edit.title === undefined && edit.content === undefined)) return n;
    changed = true;
    return {
      ...n,
      ...(edit.title !== undefined ? { label: edit.title, title: edit.title } : {}),
      ...(edit.content !== undefined ? { content: edit.content } : {}),
    };
  });
  return changed ? { ...data, nodes } : data;
}
