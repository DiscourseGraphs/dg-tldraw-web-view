"use client";

import { useEffect, useRef, useState } from "react";
import { useValue, type Editor } from "tldraw";
import type { DiscourseNodeShape } from "@dg/shared";
import { draftShapes, updateDraft } from "@/lib/drafts";
import { canvasNodeTypes, STATUS_SUGGESTIONS } from "@/lib/nodeTypes";
import type { GraphIndex } from "@/lib/graph";
import { TypePill } from "./PanelBits";

const buttonClass =
  "rounded-md border border-[var(--dg-line)] bg-white px-2.5 py-1 text-xs font-medium hover:bg-[var(--dg-bg)] disabled:opacity-50";

/** What a converted node was made from, in words. */
const FROM: Record<string, string> = { note: "a sticky", text: "a text box", geo: "a shape", image: "an image" };

interface DraftMeta {
  createdBy?: string | null;
  createdAt?: string;
  convertedFrom?: string;
  /** The label the converted card carried (e.g. GAP), when it had one. */
  label?: string;
  /** A checkbox the converted card started with (☐ ☑ ☒). */
  mark?: string;
  /** The converted card's text after its first paragraph (the title), e.g. an evidence card's figure and source lines. */
  detail?: string;
}

/**
 * The Node tab for a node made on the canvas. Its title and type live in its cards, so this is
 * where they are edited; a change applies to every card of the node, on every page.
 */
export function DraftPane({ editor, index, nodeId }: { editor: Editor | null; index: GraphIndex | null; nodeId: string }) {
  const shapes = useValue("dg-draft-shapes", () => (editor ? draftShapes(editor, nodeId) : []), [editor, nodeId]);
  const first: DiscourseNodeShape | undefined = shapes[0];
  const savedTitle = first?.props.title ?? "";
  const [title, setTitle] = useState(savedTitle);
  const savedStatus = first?.props.status ?? "";
  const [status, setStatus] = useState(savedStatus);
  const typingStatus = useRef(false);
  const typing = useRef(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  // Follow edits made by someone else in the room, unless the user is typing here.
  useEffect(() => {
    if (!typing.current) setTitle(savedTitle);
  }, [savedTitle]);
  useEffect(() => {
    if (!typingStatus.current) setStatus(savedStatus);
  }, [savedStatus]);
  // A new, untitled node asks for its title straight away.
  useEffect(() => {
    // Not while the card itself is being edited: that has the focus.
    if (!savedTitle && !editor?.getEditingShapeId()) titleRef.current?.focus();
  }, [nodeId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!editor || !first)
    return <p className="text-sm text-[var(--dg-muted)]">This node is no longer on the canvas.</p>;

  const types = canvasNodeTypes(index);
  const type = types.find((t) => t.id === first.props.nodeType);
  const color = type?.color ?? first.props.color;
  const meta = (first.meta.dgDraft ?? {}) as DraftMeta;
  const pages = new Set(shapes.map((s) => editor.getAncestorPageId(s)));

  const commitTitle = () => {
    const next = title.replace(/\s+/g, " ").trim();
    if (next !== savedTitle) updateDraft(editor, nodeId, { title: next });
  };
  const commitStatus = () => {
    const next = status.replace(/\s+/g, " ").trim();
    if (next !== savedStatus) updateDraft(editor, nodeId, { status: next });
  };
  const showOnCanvas = () => {
    const here = shapes.find((s) => editor.getAncestorPageId(s) === editor.getCurrentPageId()) ?? first;
    const page = editor.getAncestorPageId(here);
    if (page && page !== editor.getCurrentPageId()) editor.setCurrentPage(page);
    editor.select(here.id);
    editor.zoomToSelection({ animation: { duration: 250 } });
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <TypePill label={type?.label ?? first.props.typeLabel} color={color} />
        <span className="text-xs text-[var(--dg-muted)]">
          draft{savedStatus ? ` · ${savedStatus}` : ""} · made on this canvas
        </span>
      </div>

      <label className="mt-3 block text-xs font-semibold uppercase tracking-wide text-[var(--dg-muted)]" htmlFor="dg-draft-title">
        Title
      </label>
      <textarea
        id="dg-draft-title"
        ref={titleRef}
        value={title}
        rows={4}
        placeholder="Name this node…"
        onFocus={() => (typing.current = true)}
        onBlur={() => {
          typing.current = false;
          commitTitle();
        }}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.blur();
          }
          if (e.key === "Escape") {
            setTitle(savedTitle);
            typing.current = false;
            e.currentTarget.blur();
          }
        }}
        className="mt-1 w-full resize-y rounded-md border border-[var(--dg-line)] bg-white px-2 py-1.5 text-sm leading-snug outline-none focus:border-[var(--dg-muted)]"
      />

      {meta.detail && (
        <div className="mt-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--dg-muted)]">Rest of the card</div>
          <p className="mt-1 whitespace-pre-wrap break-words rounded-md border border-[var(--dg-line)] bg-[var(--dg-bg)] px-2 py-1.5 text-xs leading-relaxed">
            {meta.detail}
          </p>
        </div>
      )}

      <div className="mt-3">
        <div className="text-xs font-semibold uppercase tracking-wide text-[var(--dg-muted)]">Type</div>
        <div className="mt-1 flex flex-wrap gap-1">
          {types.map((t) => {
            const selected = t.id === first.props.nodeType;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={selected}
                title={t.description}
                onClick={() => !selected && updateDraft(editor, nodeId, { type: t })}
                className="rounded-full border px-2 py-px text-[11px] font-medium"
                style={selected ? { background: t.color, borderColor: t.color, color: "#fff" } : { borderColor: t.color, color: t.color }}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      <label className="mt-3 block text-xs font-semibold uppercase tracking-wide text-[var(--dg-muted)]" htmlFor="dg-draft-status">
        Status
      </label>
      <input
        id="dg-draft-status"
        value={status}
        list="dg-draft-status-options"
        placeholder="None"
        onFocus={() => (typingStatus.current = true)}
        onBlur={() => {
          typingStatus.current = false;
          commitStatus();
        }}
        onChange={(e) => setStatus(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setStatus(savedStatus);
            typingStatus.current = false;
            e.currentTarget.blur();
          }
        }}
        className="mt-1 w-48 rounded-md border border-[var(--dg-line)] bg-white px-2 py-1 text-sm outline-none focus:border-[var(--dg-muted)]"
      />
      <datalist id="dg-draft-status-options">
        {STATUS_SUGGESTIONS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass} onClick={showOnCanvas}>
          Show on canvas
        </button>
        <span className="text-xs text-[var(--dg-muted)]">
          {shapes.length === 1 ? "1 card" : `${shapes.length} cards`}
          {pages.size > 1 ? ` on ${pages.size} pages` : ""}
        </span>
      </div>

      <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-[var(--dg-line)] pt-4 text-xs text-[var(--dg-muted)]">
        <dt>Id</dt>
        <dd className="break-all">{nodeId}</dd>
        {meta.createdBy && (<><dt>Made by</dt><dd>{meta.createdBy}</dd></>)}
        {meta.createdAt && (<><dt>Made</dt><dd>{new Date(meta.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</dd></>)}
        {meta.convertedFrom && (
          <>
            <dt>From</dt>
            <dd>
              {FROM[meta.convertedFrom] ?? `a ${meta.convertedFrom} shape`}
              {meta.label ? ` labelled ${meta.label}` : ""}
              {meta.mark ? ` with a ${meta.mark} box` : ""} on the canvas
            </dd>
          </>
        )}
      </dl>
      <p className="mt-4 text-xs leading-relaxed text-[var(--dg-muted)]">
        Drafts are stored in the canvas itself. Everyone with the canvas link sees and can edit them; nothing is written to
        the imported graph.
      </p>
    </>
  );
}
