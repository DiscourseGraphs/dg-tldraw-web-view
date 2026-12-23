"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BaseBoxShapeUtil,
  HTMLContainer,
  resizeBox,
  stopEventPropagation,
  useEditor,
  useImageOrVideoAsset,
  useIsEditing,
  type Editor,
  type TLImageShape,
  type TLResizeInfo,
  type TLShape,
  type TLShapeId,
} from "tldraw";
import {
  DEFAULT_NODE_SHAPE_SIZE,
  DISCOURSE_NODE_SHAPE,
  isDraftNodeId,
  type GroundingImage,
  discourseNodeShapeMigrations,
  discourseNodeShapeProps,
  type DiscourseNodeShape,
} from "@dg/shared";
import { readQuality, TONE_COLOR, type Quality, type QualityRow, type Tone } from "@/lib/quality";
import { Lightbox, type LightboxImage } from "./Lightbox";
import { sourceOf } from "@/lib/graph";
import { nodeFromShapeUtil, useGraph } from "./GraphProvider";
import { openNodeFromShapeUtil, useCanvasUi } from "./CanvasUiContext";
import { updateDraft } from "@/lib/drafts";
import { attachImage, cardFigure, imageAspect, restingHeight, savedFigure, setKeyFigureShown } from "@/lib/keyFigure";
import { CARD_PANEL, cardColors, type CardColors } from "@/lib/cardColors";
import { TypePill } from "./PanelBits";

/** Rounder than a sub-canvas portal (10), like the Roam plugin's nodes. */
const RADIUS = 14;

export class DiscourseNodeShapeUtil extends BaseBoxShapeUtil<DiscourseNodeShape> {
  static override type = DISCOURSE_NODE_SHAPE;
  static override props = discourseNodeShapeProps;
  static override migrations = discourseNodeShapeMigrations;

  constructor(editor: Editor) {
    super(editor);
    // Drop an image on a card to make it the card's key figure. tldraw treats any shape that has this
    // handler as a drop target for everything, in place of a frame around it: with a plain method,
    // dragging a sticky across a card in a frame would take the sticky out of the frame. So the
    // handler exists only while an image is being dragged.
    Object.defineProperty(this, "onDropShapesOver", {
      configurable: true,
      get: () => (this.draggedImage() ? this.dropImage : undefined),
    });
  }

  /** The image being dragged, when one is and nothing else is moving with it. */
  private draggedImage(): TLImageShape | null {
    if (!this.editor.isIn("select.translating")) return null;
    const only = this.editor.getOnlySelectedShape();
    return only?.type === "image" && (only as TLImageShape).props.assetId ? (only as TLImageShape) : null;
  }

  private dropImage = (card: DiscourseNodeShape, shapes: TLShape[]) => {
    const image = shapes.find((s): s is TLImageShape => s.type === "image");
    if (image) attachImage(this.editor, image, card, nodeFromShapeUtil(card.props.nodeId));
  };

  /**
   * Only for the drop above, with the pointer on the card. A card is never a parent: otherwise an
   * image pasted or added over one would land inside it.
   */
  override canReceiveNewChildrenOfType(card: DiscourseNodeShape, type: TLShape["type"]) {
    return (
      type === "image" &&
      this.draggedImage() !== null &&
      this.editor.isPointInShape(card, this.editor.inputs.getCurrentPagePoint(), { hitInside: true })
    );
  }

  getDefaultProps(): DiscourseNodeShape["props"] {
    return {
      ...DEFAULT_NODE_SHAPE_SIZE,
      nodeId: "",
      title: "Untitled node",
      content: "",
      nodeType: "",
      typeLabel: "Node",
      color: "#374151",
      expanded: false,
      showFigure: false,
      figureIndex: 0,
      showQuality: false,
      assetId: null,
      status: "",
    };
  }

  /** A draft's title is edited on the card. An imported node's text belongs to its graph. */
  override canEdit(shape: DiscourseNodeShape) {
    return isDraftNodeId(shape.props.nodeId);
  }
  override canResize() {
    return true;
  }
  override isAspectRatioLocked() {
    return false;
  }
  override onResize(shape: DiscourseNodeShape, info: TLResizeInfo<DiscourseNodeShape>) {
    return resizeBox(shape, info);
  }
  override onDoubleClick(shape: DiscourseNodeShape) {
    if (shape.props.nodeId) openNodeFromShapeUtil(shape.props.nodeId);
    // A draft goes on to edit its title on the card. Anything else stops here: returning nothing
    // lets tldraw treat a double-click on a shape it can't edit as one on empty canvas, which drops
    // a new text box on top of the card.
    if (isDraftNodeId(shape.props.nodeId)) return;
    return { id: shape.id, type: shape.type };
  }

  component(shape: DiscourseNodeShape) {
    return <DiscourseNodeCard shape={shape} />;
  }

  getIndicatorPath(shape: DiscourseNodeShape) {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, RADIUS);
    return path;
  }
}

/** Put a draft card into tldraw's editing state, as a double-click or Enter would. */
function startEditing(editor: Editor, id: TLShapeId) {
  const shape = editor.getShape(id);
  if (!shape || !editor.canEditShape(shape)) return;
  editor.markHistoryStoppingPoint("editing shape");
  editor.select(id);
  editor.setEditingShape(id);
  editor.setCurrentTool("select.editing_shape", { target: "shape", shape });
}

/**
 * The title of a draft, edited in place on its card. Enter or a click elsewhere saves it (on every
 * card of the node, as one undo step); Escape puts it back; Shift+Enter is a line break.
 */
function DraftTitleInput({ editor, nodeId, initial }: { editor: Editor; nodeId: string; initial: string }) {
  const [value, setValue] = useState(initial);
  const latest = useRef(initial);
  const start = useRef(initial);
  const cancelled = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
    // A native listener on the field itself: tldraw handles Escape on its container, which a React
    // handler would only see after tldraw had already ended the edit (and so saved it).
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation(); // and keep typing away from canvas shortcuts
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        editor.complete();
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancelled.current = true;
        editor.cancel();
      }
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, [editor]);
  // Save when editing ends, however it ends: tldraw unmounts this when the card stops being edited.
  useEffect(
    () => () => {
      if (cancelled.current) return;
      const next = latest.current.replace(/\s+/g, " ").trim();
      if (next !== start.current) updateDraft(editor, nodeId, { title: next });
    },
    [editor, nodeId],
  );
  return (
    <textarea
      ref={ref}
      value={value}
      placeholder="Name this node…"
      aria-label="Node title"
      onChange={(e) => {
        setValue(e.target.value);
        latest.current = e.target.value;
      }}
      onPointerDown={stopEventPropagation}
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        minHeight: "2.7em",
        resize: "none",
        border: "none",
        outline: "none",
        padding: 0,
        margin: 0,
        background: "transparent",
        font: "inherit",
        color: "inherit",
        lineHeight: "inherit",
      }}
    />
  );
}

/** Tables and figures first, then quote crops: the figure toggle cycles through them in this order. */
const KIND_ORDER: Record<GroundingImage["kind"], number> = { table: 0, figure: 0, other: 1, quote: 2 };
const KIND_LABEL: Record<GroundingImage["kind"], string> = { table: "Table", figure: "Figure", other: "Image", quote: "Quote" };

const btnStyle = (color: string): React.CSSProperties => ({
  flexShrink: 0,
  border: `1px solid ${color}66`,
  background: CARD_PANEL,
  color,
  borderRadius: 4,
  fontSize: 11,
  lineHeight: "16px",
  padding: "0 6px",
  cursor: "pointer",
  whiteSpace: "nowrap",
});

function DiscourseNodeCard({ shape }: { shape: DiscourseNodeShape }) {
  const editor = useEditor();
  const { index } = useGraph();
  const { openNode, openNodeId } = useCanvasUi();
  const { w, h, nodeId, expanded, figureIndex, showQuality, assetId } = shape.props;
  // A draft was made on this canvas: its title and type live in the shape, not the node store.
  const draft = isDraftNodeId(nodeId);

  // Prefer live data from the node store; fall back to the snapshot in the shape.
  const node = draft ? undefined : index?.nodesById.get(nodeId);
  const type = node ? index?.typesById.get(node.type) : undefined;
  const text = node?.label ?? shape.props.title;
  // The card shows a draft's own free text under its title. An imported node's text stays in the
  // Node tab: it is long, and often markdown with links and figures.
  const body = draft ? shape.props.content : "";
  const typeLabel = type?.label ?? shape.props.typeLabel;
  const status = draft ? shape.props.status : "";
  const color = type?.color ?? shape.props.color;
  const colors = useMemo(() => cardColors(color), [color]);
  const { fill, ink, line } = colors;
  const missing = Boolean(index && nodeId && !node && !draft);
  const isOpen = openNodeId === nodeId;
  const editing = useIsEditing(shape.id) && draft;
  // The source strip and snapshot belong to imported evidence; a draft has neither yet.
  const isEvd = !draft && (node?.type ?? shape.props.nodeType) === "EVD";
  const picture = useImageOrVideoAsset({ shapeId: shape.id, assetId, width: w });
  const source = useMemo(() => (index && isEvd ? sourceOf(index, nodeId) : undefined), [index, isEvd, nodeId]);
  const citekey = (node?.extras.citekey ?? source?.extras.citekey) as string | undefined;
  // The key figure sits above the statement: an image put on the card, else the node's own.
  const key = useMemo(() => cardFigure(shape, node), [shape, node]);
  // The other images from the paper (a quote's crop, more tables) open in a panel under the statement.
  // With an image put on the card as its key figure, that includes the node's own figure.
  const keyUrl = assetId ? null : key.own?.src;
  const figures = useMemo(
    () =>
      (node?.grounding ?? [])
        .filter((g) => g.url !== keyUrl)
        .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]),
    [node, keyUrl],
  );
  const figure = key.panelOpen && figures.length ? figures[figureIndex % figures.length] : null;
  const quality = useMemo(() => (isEvd ? readQuality(node) : null), [isEvd, node]);
  const autoHeight = expanded || Boolean(figure) || showQuality;
  const compact = !autoHeight && h < 80;
  /** Only the top row fits, so it takes the whole card and carries the text. */
  const oneLine = compact && !editing;
  const keyShown = key.shown && !compact;
  const own = keyShown && !assetId ? key.own : null;
  const [loaded, setLoaded] = useState<{ src: string; aspect: number | null } | null>(null);
  const ownSrc = own?.src;
  useEffect(() => {
    if (!ownSrc) return;
    let live = true;
    void imageAspect(ownSrc).then((aspect) => live && setLoaded({ src: ownSrc, aspect }));
    return () => {
      live = false;
    };
  }, [ownSrc]);
  const ownAspect = loaded && loaded.src === ownSrc ? loaded.aspect : undefined;
  const assetSize = picture.asset?.props;
  const keyAspect = (assetId ? (assetSize?.w && assetSize.h ? assetSize.h / assetSize.w : null) : (ownAspect ?? key.aspect)) ?? 0.62;
  const keySrc = assetId ? picture.url : ownSrc;
  const keyKind = assetId ? "figure" : (key.own?.kind ?? "figure");

  // Auto-height: while expanded or showing a figure, the card follows its content. The client that
  // made the change fits exactly; others only grow the card, so clients with slightly different
  // font metrics can't fight over the height.
  const contentRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const fitHere = useRef(false);
  const [overflowing, setOverflowing] = useState(false);
  const [zoomed, setZoomed] = useState<LightboxImage | null>(null);
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () => {
      if (autoHeight) {
        const want = Math.ceil(el.offsetHeight);
        const current = editor.getShape<DiscourseNodeShape>(shape.id);
        if (!current) return;
        const diff = want - current.props.h;
        if ((fitHere.current && Math.abs(diff) > 1) || diff > 2) {
          editor.updateShape<DiscourseNodeShape>({ id: shape.id, type: DISCOURSE_NODE_SHAPE, props: { h: want } });
          fitHere.current = false;
        }
      } else {
        const b = bodyRef.current;
        setOverflowing(Boolean(b && b.scrollHeight > b.clientHeight + 1));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (bodyRef.current) ro.observe(bodyRef.current);
    return () => ro.disconnect();
  }, [autoHeight, editor, shape.id, text, body, w, figure?.url, showQuality, keySrc, keyAspect]);

  const update = (props: Partial<DiscourseNodeShape["props"]>, meta?: DiscourseNodeShape["meta"]) => {
    fitHere.current = true;
    editor.updateShape<DiscourseNodeShape>({ id: shape.id, type: DISCOURSE_NODE_SHAPE, props, ...(meta ? { meta } : {}) });
  };
  const collapsedH = () => restingHeight(editor, shape, node, key.shown);
  // Closing the last auto-height panel snaps the card back to its collapsed height.
  const toggleExpanded = () =>
    update(expanded ? { expanded: false, ...(key.panelOpen || showQuality ? {} : { h: collapsedH() }) } : { expanded: true });
  const toggleFigure = () =>
    update(
      key.panelOpen ? { showFigure: false, ...(expanded || showQuality ? {} : { h: collapsedH() }) } : { showFigure: true },
      // Record the key figure as it is now, so that `showFigure` means only this panel from here on.
      key.available ? savedFigure(key.shown, key.own, key.aspect) : undefined,
    );
  const toggleQuality = () =>
    update(showQuality ? { showQuality: false, ...(expanded || key.panelOpen ? {} : { h: collapsedH() }) } : { showQuality: true });
  const toggleKeyFigure = () => {
    fitHere.current = true;
    setKeyFigureShown(editor, shape, node, !key.shown);
  };

  const stop = {
    onPointerDown: stopEventPropagation,
    onPointerUp: stopEventPropagation,
    onDoubleClick: stopEventPropagation,
  };
  const fontSize = w < 220 ? 12 : 14;

  return (
    <HTMLContainer
      style={{
        width: w,
        height: h,
        pointerEvents: "all",
        // A flat block of the type's color, with no title bar, white body or shadow: those belong to
        // the sub-canvas portal, which is a window onto another page.
        background: fill,
        border: draft ? `2px dashed ${color}` : `2px solid ${fill}`,
        boxShadow: isOpen ? `0 0 0 3px ${color}66` : "none",
        borderRadius: RADIUS,
        overflow: "hidden",
        color: ink,
        fontFamily: "ui-sans-serif, system-ui, sans-serif",
      }}
    >
      <div
        ref={contentRef}
        style={{ display: "flex", flexDirection: "column", height: autoHeight ? "auto" : "100%" }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            flex: oneLine ? "1 1 0" : "none",
            padding: oneLine ? "0 8px" : "8px 10px 0",
            fontSize: 11,
            whiteSpace: "nowrap",
          }}
        >
          <TypePill label={typeLabel} color={color} truncate />
          {draft && (
            <span
              title="Made on this canvas: not in the imported graph"
              style={{ flexShrink: 0, border: `1px solid ${color}80`, borderRadius: 4, padding: "0 5px", fontWeight: 600 }}
            >
              draft
            </span>
          )}
          {/* Short of room, this gives way before the type does. */}
          {(status || missing) && (
            <span style={{ flex: "0 1000 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
              {status || "not in store"}
            </span>
          )}
          {/* A card too short for its text shows the start of it here, in place of the id. */}
          <span
            style={{
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              ...(oneLine ? { fontSize: 12, fontWeight: 500 } : { textAlign: "right", opacity: 0.8 }),
            }}
          >
            {oneLine ? text : !draft && nodeId}
          </span>
          <button
            type="button"
            {...stop}
            onClick={(e) => {
              e.stopPropagation();
              if (draft) startEditing(editor, shape.id);
              if (nodeId) openNode(nodeId);
            }}
            title={draft ? "Rename it here; its text, type and status are in the side panel" : "Open in the side panel"}
            style={btnStyle(ink)}
          >
            {draft ? "Edit" : "Open"}
          </button>
        </div>

        {keyShown && (
          <div
            className="dg-figure"
            style={{
              ...(autoHeight ? { height: Math.round((w - 4) * keyAspect), flexShrink: 0 } : { flex: "1 1 0", minHeight: 40 }),
              position: "relative",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              marginTop: 8,
              background: CARD_PANEL,
              borderTop: `1px solid ${line}`,
              borderBottom: `1px solid ${line}`,
              overflow: "hidden",
            }}
          >
            {keySrc && !(own && ownAspect === null) ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- a canvas asset or an image from the source site, sized by the card */}
                <img
                  src={keySrc}
                  alt={own ? (own.caption ?? own.label) : text}
                  draggable={false}
                  style={{ display: "block", maxWidth: "100%", maxHeight: "100%", objectFit: "contain", pointerEvents: "none" }}
                />
                <button
                  type="button"
                  className="dg-figure-zoom"
                  {...stop}
                  onClick={() => setZoomed({ url: keySrc, label: own?.label ?? (text || "Key figure"), caption: own?.caption })}
                  title={own ? `${own.label}: enlarge` : "Enlarge"}
                  style={{ ...btnStyle(ink), position: "absolute", top: 4, right: 4, background: "rgba(255,255,255,0.92)" }}
                >
                  Enlarge
                </button>
              </>
            ) : (
              <span style={{ fontSize: 11 }}>{own && ownAspect === null ? "The figure didn’t load" : "Loading image…"}</span>
            )}
          </div>
        )}

        {!oneLine && (
          <div
            ref={bodyRef}
            style={{
              // Under a figure the text takes the room it needs first, and the figure the rest.
              flex: autoHeight ? "none" : keyShown ? "0 1 auto" : "1 1 0",
              minHeight: 0,
              overflow: "hidden",
              padding: "6px 10px",
              fontSize,
              fontWeight: 500,
              lineHeight: 1.35,
              overflowWrap: "anywhere",
              ...(overflowing && !autoHeight
                ? { maskImage: "linear-gradient(to bottom, #000 calc(100% - 1.6em), transparent)" }
                : {}),
            }}
          >
            {editing ? (
              <DraftTitleInput editor={editor} nodeId={nodeId} initial={shape.props.title} />
            ) : (
              <>
                {text || (
                  <span style={{ fontStyle: "italic", opacity: 0.8 }}>
                    {draft && !body ? "Untitled. Double-click to name it." : ""}
                  </span>
                )}
                {body && (
                  <div style={{ marginTop: 6, fontSize: Math.max(11, fontSize - 2), fontWeight: 400, whiteSpace: "pre-wrap" }}>{body}</div>
                )}
              </>
            )}
          </div>
        )}

        {/* With only the figure open the card is auto-height, so the full text already shows. */}
        {!compact && ((overflowing && !autoHeight) || expanded) && (
          <div style={{ display: "flex", justifyContent: "flex-end", padding: "0 10px 6px", flexShrink: 0 }}>
            <button type="button" className="dg-hover-underline" {...stop} onClick={toggleExpanded} style={{ ...btnStyle(ink), border: "none", background: "none", padding: 0 }}>
              {expanded ? "Hide" : "Show more"}
            </button>
          </div>
        )}

        {isEvd && !compact && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexShrink: 0,
              padding: "4px 10px",
              borderTop: `1px solid ${line}`,
              background: CARD_PANEL,
              fontSize: 11,
            }}
          >
            <span style={{ opacity: 0.8 }}>Source</span>
            {citekey ? (
              <button
                type="button"
                className="dg-hover-underline"
                {...stop}
                onClick={() => source && openNode(source.id)}
                disabled={!source}
                title={source ? `Open ${source.id} in the side panel` : "Source not in the node store"}
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: "none",
                  background: "none",
                  padding: 0,
                  color: ink,
                  fontSize: 11,
                  textAlign: "left",
                  cursor: source ? "pointer" : "default",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                @{citekey}
              </button>
            ) : (
              <span style={{ flex: 1, opacity: 0.6 }}>unknown</span>
            )}
            {key.available && (
              <button type="button" {...stop} onClick={toggleKeyFigure} title={key.shown ? "Hide the key figure" : "Show the key figure above the text"} style={btnStyle(ink)}>
                {key.shown ? "▾" : "▸"} {KIND_LABEL[keyKind]}
              </button>
            )}
            {(figures.length > 0 || !key.available) && (
              <button
                type="button"
                {...stop}
                onClick={figures.length ? toggleFigure : undefined}
                aria-disabled={!figures.length}
                title={figures.length ? (figure ? "Hide the snapshot" : "Show the grounding snapshot from the paper") : "No snapshot available"}
                style={{ ...btnStyle(ink), ...(figures.length ? {} : { opacity: 0.4, cursor: "not-allowed" }) }}
              >
                {figure ? "▾" : "▸"} {figures.length ? KIND_LABEL[figures[0].kind] : "Snapshot"}
              </button>
            )}
          </div>
        )}

        {quality && !compact && (
          <QualityStrip quality={quality} colors={colors} open={showQuality} onToggle={toggleQuality} stop={stop} />
        )}
        {quality && showQuality && <QualityGrid quality={quality} colors={colors} />}

        {figure && (
          <div style={{ borderTop: `1px solid ${line}`, background: CARD_PANEL, padding: 6, flexShrink: 0 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- remote image from the source site, sized by the card */}
            <img
              src={figure.url}
              alt={figure.caption ?? figure.label}
              draggable={false}
              {...stop}
              onClick={() => setZoomed(figure)}
              title="Click to enlarge"
              style={{ display: "block", width: "100%", border: `1px solid ${line}`, borderRadius: 4, background: "#fff", cursor: "zoom-in" }}
            />
            <div style={{ display: "flex", gap: 8, alignItems: "baseline", marginTop: 4, fontSize: 11 }}>
              <span style={{ flex: 1 }}>{figure.label.replace(/^./, (c) => c.toUpperCase())} · click to enlarge</span>
              {figures.length > 1 && (
                <button
                  type="button"
                  {...stop}
                  onClick={() => update({ figureIndex: (figureIndex + 1) % figures.length })}
                  style={btnStyle(ink)}
                >
                  Next ({(figureIndex % figures.length) + 1}/{figures.length})
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      {zoomed && <Lightbox image={zoomed} onClose={() => setZoomed(null)} />}
    </HTMLContainer>
  );
}

function Dot({ tone, size = 8 }: { tone: Tone; size?: number }) {
  return <span style={{ display: "inline-block", width: size, height: size, borderRadius: "50%", background: TONE_COLOR[tone], flexShrink: 0 }} />;
}

const tip = (r: QualityRow) => `${r.label}: ${r.status}`;

/** Headline signals (TRIPOD, Open data, AI check) and the shared Quality toggle. */
function QualityStrip({
  quality,
  colors,
  open,
  onToggle,
  stop,
}: {
  quality: Quality;
  colors: CardColors;
  open: boolean;
  onToggle: () => void;
  stop: Record<string, (e: React.PointerEvent | React.MouseEvent) => void>;
}) {
  const item = (r: QualityRow, label: React.ReactNode) => (
    <span title={tip(r)} style={{ display: "inline-flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
      {label}
      <Dot tone={r.tone} />
    </span>
  );
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        flexShrink: 0,
        padding: "4px 10px",
        borderTop: `1px solid ${colors.line}`,
        background: CARD_PANEL,
        fontSize: 11,
      }}
    >
      {quality.tripod && item(quality.tripod, <>TRIPOD {quality.tripodPct != null ? `${quality.tripodPct}%` : ""}</>)}
      {item(quality.openData, "Open data")}
      {item(quality.aiCheck, "AI check")}
      <span style={{ flex: 1 }} />
      <button type="button" {...stop} onClick={onToggle} title={open ? "Hide quality signals" : "Show quality signals"} style={btnStyle(colors.ink)}>
        {open ? "▾" : "▸"} Quality
      </button>
    </div>
  );
}

/** Validity / Design / Analyses signals as dots. Hover for the value; the Node tab has the detail. */
function QualityGrid({ quality, colors }: { quality: Quality; colors: CardColors }) {
  return (
    <div style={{ borderTop: `1px solid ${colors.line}`, background: CARD_PANEL, padding: "4px 10px 8px", fontSize: 11, flexShrink: 0 }}>
      {quality.rigor.map((g) => (
        <div key={g.subgroup} style={{ display: "flex", gap: 8, alignItems: "baseline", marginTop: 4 }}>
          <span style={{ width: 56, flexShrink: 0, fontWeight: 600 }}>{g.subgroup}</span>
          <span style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px" }}>
            {g.rows.map((r) => (
              <span key={r.key} title={tip(r)} style={{ display: "inline-flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
                <Dot tone={r.tone} size={7} />
                {SHORT[r.key] ?? r.label}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Short names for the card grid; full names are in the tooltip and the Node tab. */
const SHORT: Record<string, string> = {
  "construct-validity": "construct",
  "internal-validity": "internal",
  "external-validity": "external",
  "statistical-rigor": "stat. concl.",
  "data-leakage": "leakage",
  "baseline-adequacy": "baseline",
  "train-dev-test": "split",
  "human-baseline": "human base.",
  "prompt-engineering": "prompting",
  "ablation-experiments": "ablation",
  "confidence-intervals": "intervals",
  "multiple-comparisons": "mult. comp.",
  "chance-corrected-metrics": "chance-corr.",
  "statistical-power": "power",
};
