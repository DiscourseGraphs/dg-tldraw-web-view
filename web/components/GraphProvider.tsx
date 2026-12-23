"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { emptyGraph, type GraphData } from "@dg/shared";
import { useValue, type Editor } from "tldraw";
import { indexGraph, type GraphIndex } from "@/lib/graph";
import { DEFAULT_GRAPH_URL, loadGraph, loadedGraph, readRoomGraph, type RoomGraphRef } from "@/lib/roomGraph";
import { applyNodeEdits, useNodeEdits } from "@/lib/nodeEdits";

/** Where the room's node list comes from: its own import, the app's default, or nowhere (empty). */
export type GraphSource =
  | { kind: "room"; ref: RoomGraphRef }
  | { kind: "default"; url: string }
  | { kind: "none" };

interface GraphState {
  index: GraphIndex | null;
  /** The list as it was imported, without this canvas's edits: what "Revert to imported" restores. */
  baseIndex: GraphIndex | null;
  error: string | null;
  /** Null until the canvas has loaded the room, which says which list it uses. */
  source: GraphSource | null;
}

const GraphContext = createContext<GraphState>({ index: null, baseIndex: null, error: null, source: null });

/** The list in use, for shape utils: they are classes, so they can't read React context (see CanvasUiContext). */
let registeredIndex: GraphIndex | null = null;
export const nodeFromShapeUtil = (id: string) => registeredIndex?.nodesById.get(id);

const EMPTY = indexGraph(emptyGraph());
const indexes = new WeakMap<GraphData, GraphIndex>();
function indexOf(data: GraphData): GraphIndex {
  let index = indexes.get(data);
  if (!index) indexes.set(data, (index = indexGraph(data)));
  return index;
}

/** The node list for the room open in `editor`: its own if it imported one, else the default. */
export function GraphProvider({ editor, children }: { editor: Editor | null; children: React.ReactNode }) {
  const ref = useValue("room node list", () => (editor ? readRoomGraph(editor) : undefined), [editor]);
  const source = useMemo<GraphSource | null>(() => {
    if (ref === undefined) return null;
    if (ref) return { kind: "room", ref };
    return DEFAULT_GRAPH_URL ? { kind: "default", url: DEFAULT_GRAPH_URL } : { kind: "none" };
  }, [ref]);
  const url = source?.kind === "room" ? source.ref.url : source?.kind === "default" ? source.url : null;

  // A list this page already has (loaded before, or just imported) is used at once, so switching
  // lists doesn't flash "Loading"; anything else is fetched, and the re-render picks it up.
  const [failed, setFailed] = useState<{ url: string; error: string } | null>(null);
  const [, setLoadedUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!url || loadedGraph(url)) return;
    let cancelled = false;
    loadGraph(url).then(
      () => !cancelled && setLoadedUrl(url),
      (e: unknown) => !cancelled && setFailed({ url, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [url]);

  const loadedData = url ? loadedGraph(url) : null;
  // Titles and text edited on this canvas lie over the imported list, so every view — cards,
  // Explore, the Node tab — reads the same text.
  const edits = useNodeEdits(editor);
  const data = useMemo(() => (loadedData ? applyNodeEdits(loadedData, edits) : null), [loadedData, edits]);
  const error = failed && failed.url === url ? failed.error : null;
  const value = useMemo<GraphState>(
    () => ({
      index: source?.kind === "none" ? EMPTY : data ? indexOf(data) : null,
      baseIndex: source?.kind === "none" ? EMPTY : loadedData ? indexOf(loadedData) : null,
      error,
      source,
    }),
    [source, data, loadedData, error],
  );
  const { index } = value;
  useEffect(() => {
    registeredIndex = index;
    return () => {
      if (registeredIndex === index) registeredIndex = null;
    };
  }, [index]);
  return <GraphContext.Provider value={value}>{children}</GraphContext.Provider>;
}

export const useGraph = () => useContext(GraphContext);
