import { isGraphData, jsonLdToGraph, type GraphData } from "@dg/shared";
import { uniqueId, type Editor } from "tldraw";

/*
 * Each room can have its own node list (the nodes Explore offers). The list is a converted node
 * store uploaded to the sync worker (/api/graphs/…); the room's document meta points at it, so
 * everyone in the room sees the same list and it travels with the room. A room without one uses the
 * app's default list (DEFAULT_GRAPH_URL), or none.
 */

/** Where a room's own list lives, in the room's document meta. */
export interface RoomGraphRef {
  url: string;
  /** What was imported: the file name(s). */
  name: string;
  nodes: number;
  importedAt: string;
}

const META_KEY = "dgGraph";

export const SYNC_URL = process.env.NEXT_PUBLIC_SYNC_URL?.replace(/\/+$/, "") || null;

/**
 * The list a room without its own uses. Unset: the built-in /graph.json (LIVES). "none" (or empty):
 * no list, so a new room starts with an empty Explore tab and the core node types.
 */
const configured = process.env.NEXT_PUBLIC_DEFAULT_GRAPH;
export const DEFAULT_GRAPH_URL: string | null =
  configured === undefined ? "/graph.json" : configured.trim() && configured.trim() !== "none" ? configured.trim() : null;

/** Rooms can import a list only with a sync worker to store it on. */
export const CAN_IMPORT_GRAPH = Boolean(SYNC_URL);

/** Lists this page has loaded, by URL. A list's URL never changes content (write once). */
const loaded = new Map<string, GraphData>();
const loading = new Map<string, Promise<GraphData>>();

/** A list already in memory, or null. */
export const loadedGraph = (url: string): GraphData | null => loaded.get(url) ?? null;

/** Fetch a list once per page. */
export function loadGraph(url: string): Promise<GraphData> {
  const have = loaded.get(url);
  if (have) return Promise.resolve(have);
  let p = loading.get(url);
  if (!p) {
    p = fetch(url)
      .then(async (r) => {
        if (!r.ok) throw new Error(`${url.split("/").pop()}: ${r.status}`);
        const data = (await r.json()) as GraphData;
        loaded.set(url, data);
        return data;
      })
      .finally(() => loading.delete(url));
    loading.set(url, p);
  }
  return p;
}

/**
 * The room's own list, if it has one. Only a list stored on this app's sync worker counts: anyone
 * in a room can edit its document, and that shouldn't send everyone's browser to another host.
 */
export function readRoomGraph(editor: Editor): RoomGraphRef | null {
  const ref = editor.getDocumentSettings().meta[META_KEY] as Partial<RoomGraphRef> | undefined;
  const ok = ref && typeof ref.url === "string" && SYNC_URL && ref.url.startsWith(`${SYNC_URL}/api/graphs/`);
  return ok ? (ref as RoomGraphRef) : null;
}

/** Point the room at a list, or back at the default (null). Not undoable: it changes the list for everyone. */
export function setRoomGraph(editor: Editor, ref: RoomGraphRef | null) {
  const meta = { ...editor.getDocumentSettings().meta };
  if (ref) meta[META_KEY] = { ...ref };
  else delete meta[META_KEY];
  editor.run(() => editor.updateDocumentSettings({ meta }), { history: "ignore" });
}

/**
 * Read JSON-LD files (Discourse Graph or MIRA), or one ready-made graph.json, into a node store.
 * Several JSON-LD files merge into one list.
 */
export async function readGraphFiles(files: File[]): Promise<{ graph: GraphData; dropped: number }> {
  const docs = await Promise.all(
    files.map(async (f) => {
      try {
        return { name: f.name, doc: JSON.parse(await f.text()) as unknown };
      } catch {
        throw new Error(`${f.name} is not JSON.`);
      }
    }),
  );
  if (docs.length === 1 && isGraphData(docs[0].doc)) return { graph: docs[0].doc, dropped: 0 };
  if (docs.some((d) => isGraphData(d.doc))) throw new Error("Import one converted graph.json on its own, or JSON-LD files.");
  const result = jsonLdToGraph(docs);
  if (!result.graph.nodes.length) throw new Error("No nodes found. Is this Discourse Graph or MIRA JSON-LD?");
  return result;
}

/** Upload a node store to the sync worker and point the room at it. */
export async function importRoomGraph(editor: Editor, graph: GraphData, name: string): Promise<RoomGraphRef> {
  if (!SYNC_URL) throw new Error("Importing a node list needs a sync worker.");
  const url = `${SYNC_URL}/api/graphs/${uniqueId()}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: new Blob([JSON.stringify(graph)], { type: "application/json" }),
  });
  if (!response.ok) throw new Error(`Upload failed: ${response.status} ${await response.text().catch(() => "")}`.trim());
  const ref: RoomGraphRef = { url, name, nodes: graph.nodes.length, importedAt: new Date().toISOString() };
  // This page already has the list: no need to download what it just uploaded.
  loaded.set(url, graph);
  setRoomGraph(editor, ref);
  return ref;
}
