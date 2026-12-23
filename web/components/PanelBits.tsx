"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/** Small pieces shared by the Explore and Node panes. */

export const panelButtonClass =
  "rounded-md border border-[var(--dg-line)] bg-white px-2.5 py-1 text-xs font-medium hover:bg-[var(--dg-bg)] disabled:opacity-50";

export const panelLabelClass = "block text-xs font-semibold uppercase tracking-wide text-[var(--dg-muted)]";

/**
 * A text box in the side panel that edits something shared: a draft's title, an imported node's
 * text. The saved value is the truth, so an edit by someone else in the room shows up here — unless
 * this is the box being typed in. Blur saves; Escape puts the saved value back. In a single-line
 * field Enter saves too; in a multiline one it is a line break.
 */
export function TextField({
  id,
  label,
  saved,
  onCommit,
  rows = 3,
  placeholder,
  multiline = false,
  collapseWhitespace = false,
  autoFocus = false,
  inputRef,
  hint,
}: {
  id: string;
  label?: string;
  saved: string;
  onCommit: (next: string) => void;
  rows?: number;
  placeholder?: string;
  multiline?: boolean;
  /** Titles are one run of text: newlines and runs of spaces collapse to single spaces. */
  collapseWhitespace?: boolean;
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  hint?: string;
}) {
  const [value, setValue] = useState(saved);
  const typing = useRef(false);
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? own;

  // Follow edits made by someone else in the room, unless the user is typing here.
  useEffect(() => {
    if (!typing.current) setValue(saved);
  }, [saved]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
    // Only on mount: focusing later would steal the caret from wherever it is.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = () => {
    const next = collapseWhitespace ? value.replace(/\s+/g, " ").trim() : value.replace(/[ \t]+$/gm, "").trim();
    if (next !== value) setValue(next);
    if (next !== saved) onCommit(next);
  };

  return (
    <>
      {label && (
        <label className={`mt-3 ${panelLabelClass}`} htmlFor={id}>
          {label}
        </label>
      )}
      <textarea
        id={id}
        ref={ref}
        value={value}
        rows={rows}
        placeholder={placeholder}
        onFocus={() => (typing.current = true)}
        onBlur={() => {
          typing.current = false;
          commit();
        }}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !multiline && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.blur();
          }
          if (e.key === "Escape") {
            setValue(saved);
            typing.current = false;
            e.currentTarget.blur();
          }
        }}
        className="mt-1 w-full resize-y rounded-md border border-[var(--dg-line)] bg-white px-2 py-1.5 text-sm leading-snug outline-none focus:border-[var(--dg-muted)]"
      />
      {hint && <p className="mt-1 text-[11px] text-[var(--dg-muted)]">{hint}</p>}
    </>
  );
}

/** `truncate`: give way (with an ellipsis) where space is short, as on a narrow card. */
export function TypePill({ label, color, small, truncate }: { label: string; color: string; small?: boolean; truncate?: boolean }) {
  return (
    <span
      className={`inline-block ${truncate ? "min-w-0 truncate" : "shrink-0"} rounded font-semibold uppercase tracking-wide text-white ${small ? "px-1 py-px text-[10px]" : "px-1.5 py-0.5 text-[11px]"}`}
      style={{ background: color }}
    >
      {label}
    </span>
  );
}

/** "● on canvas ×2": click to jump to the card (repeat to step through copies). */
export function PlacedBadge({ count, onJump }: { count: number; onJump: () => void }) {
  if (!count) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onJump();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="shrink-0 whitespace-nowrap rounded px-1 text-[11px] font-medium text-[var(--dg-accent)] hover:bg-[#16653414] hover:underline"
      title={count > 1 ? `On the canvas ${count} times: click to jump, again for the next copy` : "On the canvas: click to jump to it"}
    >
      ● on canvas{count > 1 ? ` ×${count}` : ""}
    </button>
  );
}
