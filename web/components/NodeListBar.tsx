"use client";

import { useRef, useState } from "react";
import type { Editor } from "tldraw";
import { CAN_IMPORT_GRAPH, importRoomGraph, readGraphFiles, readRoomGraph, setRoomGraph, type RoomGraphRef } from "@/lib/roomGraph";
import { useGraph } from "./GraphProvider";

type Status =
  | { kind: "idle" }
  | { kind: "busy"; text: string }
  | { kind: "done"; text: string; undo?: RoomGraphRef | null }
  | { kind: "error"; text: string };

const button = "underline decoration-dotted underline-offset-2 hover:text-[var(--dg-ink)] disabled:no-underline disabled:opacity-50";

/**
 * Which node list this room's Explore tab shows, and the controls to give the room its own: import
 * Discourse Graph or MIRA JSON-LD (or a converted graph.json), replace it, or go back to the default.
 * The list is shared by everyone in the room.
 */
export function NodeListBar({ editor }: { editor: Editor | null }) {
  const { index, source } = useGraph();
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (!source) return null;

  const count = index?.data.nodes.length ?? 0;
  const canImport = Boolean(editor) && CAN_IMPORT_GRAPH && status.kind !== "busy";
  const importTitle = CAN_IMPORT_GRAPH
    ? "Load Discourse Graph or MIRA JSON-LD (several files merge into one list), or a converted graph.json. Everyone in this room sees it."
    : "Importing a node list needs the sync server (NEXT_PUBLIC_SYNC_URL).";

  const onFiles = async (files: File[]) => {
    if (!editor || !files.length) return;
    const previous = readRoomGraph(editor);
    setStatus({ kind: "busy", text: `Reading ${files.length === 1 ? files[0].name : `${files.length} files`}…` });
    try {
      const { graph, dropped } = await readGraphFiles(files);
      setStatus({ kind: "busy", text: `Uploading ${graph.nodes.length} nodes…` });
      const name = files.map((f) => f.name).join(", ");
      await importRoomGraph(editor, graph, name);
      setStatus({
        kind: "done",
        text: `Imported ${graph.nodes.length} nodes and ${graph.relations.length} links${dropped ? ` (${dropped} links skipped: their other end isn't in the file)` : ""}.`,
        undo: previous,
      });
    } catch (e) {
      setStatus({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  };

  const remove = () => {
    if (!editor || source.kind !== "room") return;
    const previous = source.ref;
    setRoomGraph(editor, null);
    setConfirmRemove(false);
    setStatus({ kind: "done", text: "Removed this room's node list.", undo: previous });
  };

  return (
    <div className="space-y-1 text-[11px] text-[var(--dg-muted)]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="min-w-0 truncate" title={source.kind === "room" ? `Imported ${new Date(source.ref.importedAt).toLocaleString()}` : undefined}>
          {source.kind === "room" ? (
            <>
              Nodes: <span className="font-medium text-[var(--dg-ink)]">{source.ref.name}</span>
            </>
          ) : source.kind === "default" ? (
            <>Nodes: the built-in list</>
          ) : (
            <>No node list in this room yet</>
          )}
        </span>
        <button type="button" className={button} disabled={!canImport} title={importTitle} onClick={() => input.current?.click()}>
          {source.kind === "room" ? "Replace…" : "Import nodes…"}
        </button>
        {source.kind === "room" &&
          (confirmRemove ? (
            <span>
              Remove for everyone?{" "}
              <button type="button" className={button} onClick={remove}>
                Remove
              </button>{" "}
              <button type="button" className={button} onClick={() => setConfirmRemove(false)}>
                Keep
              </button>
            </span>
          ) : (
            <button type="button" className={button} disabled={!editor} onClick={() => setConfirmRemove(true)} title="Stop using this list in this room. Cards already on the canvas stay.">
              Remove
            </button>
          ))}
      </div>
      {source.kind === "none" && count === 0 && status.kind === "idle" && (
        <p>
          Make nodes with the buttons below{CAN_IMPORT_GRAPH ? ", or import a Discourse Graph or MIRA JSON-LD export to search and drag its nodes in" : ""}.
        </p>
      )}
      {status.kind !== "idle" && (
        <p role="status" className={status.kind === "error" ? "text-[#b91c1c]" : undefined}>
          {status.text}{" "}
          {status.kind === "done" && status.undo !== undefined && editor && (
            <button
              type="button"
              className={button}
              onClick={() => {
                setRoomGraph(editor, status.undo ?? null);
                setStatus({ kind: "idle" });
              }}
            >
              Undo
            </button>
          )}{" "}
          {status.kind !== "busy" && (
            <button type="button" className={button} onClick={() => setStatus({ kind: "idle" })} aria-label="Dismiss">
              ✕
            </button>
          )}
        </p>
      )}
      <input
        ref={input}
        type="file"
        multiple
        accept=".jsonld,.json,application/ld+json,application/json"
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void onFiles(files);
        }}
      />
    </div>
  );
}
