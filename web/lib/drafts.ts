import {
  createShapeId,
  renderPlaintextFromRichText,
  type Editor,
  type TLArrowBinding,
  type TLImageAsset,
  type TLImageShape,
  type TLShape,
  type TLShapeId,
  type VecLike,
} from "tldraw";
import {
  DISCOURSE_NODE_SHAPE,
  DRAFT_NODE_PREFIX,
  defaultNodeShapeSize,
  type DiscourseNodeShape,
  type GraphNode,
  type GraphNodeType,
} from "@dg/shared";
import type { GraphIndex } from "./graph";
import { labelCodes, readCheckbox, readLabel, statusForLabel, typeForCode } from "./nodeTypes";

/*
 * Nodes made on the canvas: new ones, and ones converted from a sticky, text, labelled shape or
 * image. They are "drafts": not in the imported node store, and stored entirely in their shape, so
 * everyone in the room sees and edits them and nothing is written anywhere else. The interaction
 * follows the Discourse Graph Roam plugin's canvas (Convert to, make node from image), without
 * its backend.
 */

export const newDraftNodeId = () => `${DRAFT_NODE_PREFIX}${crypto.randomUUID().slice(0, 8)}`;

/** The type snapshot a card carries so it renders without the store. */
export const typeProps = (t: GraphNodeType) => ({ nodeType: t.id, typeLabel: t.label, color: t.color });

/** The user's name, or null while they haven't set one. */
function userName(editor: Editor) {
  const name = editor.user.getName();
  return name && name !== "New user" ? name : null;
}

/** Who made a draft and when. Kept in the shape's meta, so a later export can credit them. */
function provenance(editor: Editor, extra: Record<string, unknown> = {}) {
  return { dgDraft: { createdBy: userName(editor), createdAt: new Date().toISOString(), ...extra } };
}

const CARD_HEADER_H = 28;
const LINE_H = 19;
const CONTENT_LINE_H = 16;

/** Lines `text` takes on a card `w` wide, at `perChar` px a character, counting its own line breaks. */
function textLines(text: string, w: number, perChar: number, cap: number) {
  if (!text) return 0;
  let lines = 0;
  for (const para of text.split("\n")) lines += Math.max(1, Math.ceil((para.length * perChar) / (w - 22)));
  return Math.min(cap, lines);
}

/**
 * A text card big enough for its title (to eight lines) and the first lines of its free text; what
 * doesn't fit gets "Show more". `width` keeps the width of the shape a card replaces (240 to 480),
 * so a converted board keeps its layout; the card is never taller than its text needs, so it can't
 * run into what was below.
 */
function textCardSize(nodeType: string, title: string, content = "", width?: number) {
  const base = defaultNodeShapeSize(nodeType);
  const w = width ? Math.min(480, Math.max(240, width)) : base.w;
  const lines = Math.max(1, textLines(title, w, 7.4, 8));
  const bodyH = content ? 6 + textLines(content, w, 6.6, 6) * CONTENT_LINE_H : 0;
  return { w, h: Math.max(width ? 80 : base.h, CARD_HEADER_H + 22 + lines * LINE_H + bodyH) };
}

/** A card with an image above a short title. */
function imageCardSize(aspect: number, title: string) {
  const w = 320;
  const imageH = Math.round(Math.min(340, Math.max(60, (w - 4) * aspect)));
  const lines = title ? Math.min(3, Math.ceil((title.length * 7.4) / (w - 22))) : 1;
  return { w, h: CARD_HEADER_H + imageH + 18 + lines * LINE_H };
}

/* ------------------------------------------------------------------------------------------- */
/* New nodes                                                                                    */
/* ------------------------------------------------------------------------------------------- */

/** Make a draft node. `at` is the card's centre in page space; the default is the viewport centre. */
export function createDraftNode(editor: Editor, type: GraphNodeType, opts: { title?: string; at?: VecLike } = {}) {
  const title = opts.title?.replace(/\s+/g, " ").trim() ?? "";
  const { w, h } = textCardSize(type.id, title);
  const c = opts.at ?? editor.getViewportPageBounds().center;
  const id = createShapeId();
  const nodeId = newDraftNodeId();
  editor.markHistoryStoppingPoint("new node");
  editor.createShape<DiscourseNodeShape>({
    id,
    type: DISCOURSE_NODE_SHAPE,
    x: c.x - w / 2,
    y: c.y - h / 2,
    props: { w, h, nodeId, title, content: "", ...typeProps(type), assetId: null, status: "" },
    meta: provenance(editor),
  });
  editor.select(id);
  return { shapeId: id, nodeId };
}

/* ------------------------------------------------------------------------------------------- */
/* Converting what is already on the canvas                                                     */
/* ------------------------------------------------------------------------------------------- */

const TEXT_SHAPES = new Set(["note", "text", "geo"]);

/** The plain text of a sticky, text or geo shape, one line per paragraph. */
function shapeLines(editor: Editor, shape: TLShape): string {
  const props = shape.props as { richText?: Parameters<typeof renderPlaintextFromRichText>[1] };
  return props.richText ? renderPlaintextFromRichText(editor, props.richText) : "";
}

/** The plain text of a sticky, text or geo shape, whitespace collapsed. */
export function shapeText(editor: Editor, shape: TLShape): string {
  return shapeLines(editor, shape).replace(/\s+/g, " ").trim();
}

/** Stickies and text boxes, shapes with a label, and images can become nodes. */
export function isConvertible(editor: Editor, shape: TLShape | null | undefined): shape is TLShape {
  if (!shape || shape.isLocked) return false;
  if (shape.type === "image") return Boolean((shape as TLImageShape).props.assetId);
  if (!TEXT_SHAPES.has(shape.type)) return false;
  return shape.type !== "geo" || shapeText(editor, shape).length > 0;
}

/**
 * A card's title and the rest of its text. The title is the first paragraph (an evidence card is
 * a statement, then lines for the figure, how it was read and the source); `detail` keeps the
 * rest, one line per paragraph, with runs of empty lines cut to one.
 */
function splitTitle(text: string): { title: string; detail: string } {
  const lines = text.split("\n").map((l) => l.trimEnd());
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return { title: "", detail: "" };
  const detail = lines
    .slice(first + 1)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title: lines[first].replace(/\s+/g, " ").trim(), detail };
}

/** What a text card says: its label and checkbox, if any, then its title and the rest. */
interface CardText {
  /** The label's code (e.g. "GAP") and the type it names, when the card has a label. */
  label: { code: string; type: GraphNodeType } | null;
  /** A checkbox the card started with (☐ ☑ ☒). */
  mark: string | null;
  title: string;
  detail: string;
}

function readCard(editor: Editor, shape: TLShape, types: GraphNodeType[]): CardText {
  const text = shapeLines(editor, shape);
  const label = readLabel(text, shape.meta, labelCodes(types));
  const type = label && typeForCode(types, label.code);
  const { mark, rest } = label && type ? label : readCheckbox(text);
  return { label: label && type ? { code: label.code, type } : null, mark, ...splitTitle(rest) };
}

/** The type a card's own label asks for ("EVD - …", or `meta.dgKind`), the label, and the card's title and detail without it. */
export function labelledType(
  editor: Editor,
  shape: TLShape,
  types: GraphNodeType[],
): { type: GraphNodeType; title: string; detail: string; label: string; mark: string | null } | null {
  if (!TEXT_SHAPES.has(shape.type)) return null;
  const card = readCard(editor, shape, types);
  return card.label ? { type: card.label.type, title: card.title, detail: card.detail, label: card.label.code, mark: card.mark } : null;
}

/**
 * The node in the room's node list a shape stands for, if any. A board script records the node's
 * database id in `meta.dgId`: a short id the list uses ("REQ-12"; a MIRA JSON-LD import keeps the
 * last segment of its IRIs) or the node's full IRI.
 */
export function listNodeFor(shape: TLShape, index: GraphIndex | null): GraphNode | null {
  const raw = shape.meta?.dgId;
  if (!index || typeof raw !== "string" || !raw.trim()) return null;
  const id = raw.trim();
  return index.nodesById.get(id) ?? index.nodesByUrl.get(id.replace(/\/+$/, "")) ?? null;
}

/** The type a list node's card shows: the list's own type, else a plain one named by its id. */
function listNodeType(index: GraphIndex, node: GraphNode): GraphNodeType {
  return (
    index.typesById.get(node.type) ?? {
      id: node.type,
      iri: node.type,
      label: node.type,
      baseType: null,
      prefix: node.type,
      color: "#374151",
      description: "",
    }
  );
}

/** What a shape becomes: a card of a node in the node list, or a new draft. */
type Replacement = {
  label: string | null;
  mark: string | null;
} & ({ node: GraphNode; type: GraphNodeType; text: string } | { node: null; type: GraphNodeType; title: string; detail: string });

/** Room for an evidence card's source strip, which a draft doesn't have. */
const SOURCE_STRIP_H = 26;

/**
 * Replace `shape` with a card where it stands: same parent (a card in a frame stays in the frame),
 * position, rotation and z-order, and about the same size. The card is either a list node's (it
 * shows the node from the node list, as Explore's "+" does) or a new draft, whose title is the
 * text's first paragraph (minus its label, when it had one) and whose free text keeps the rest; an
 * image shows on the card. Arrows attached to the old shape move to the new card. The old shape's
 * meta (e.g. a board script's source key or `dgId`) is kept, except its label (`dgKind`), which is
 * recorded as where the card came from instead. No undo stopping point: callers mark one, so a
 * bulk conversion undoes in one step.
 */
function replaceWithNode(editor: Editor, shape: TLShape, r: Replacement): { shapeId: TLShapeId; nodeId: string; linked: boolean } {
  const id = createShapeId();
  const nodeId = r.node ? r.node.id : newDraftNodeId();
  const title = r.node ? r.node.label : r.title;
  // The rest of a converted card becomes the draft's free text, so it can be read and edited like
  // any other node text. A list node's card keeps the node's own text, and its card text goes in
  // meta.dgLinked instead.
  const content = r.node ? "" : r.detail;
  let size: { w: number; h: number };
  let assetId: TLImageShape["props"]["assetId"] = null;
  if (shape.type === "image") {
    const image = shape as TLImageShape;
    assetId = image.props.assetId;
    const asset = assetId ? editor.getAsset<TLImageAsset>(assetId) : undefined;
    const aspect = asset?.props.w && asset.props.h ? asset.props.h / asset.props.w : image.props.h / Math.max(1, image.props.w);
    size = imageCardSize(aspect, title);
  } else {
    size = textCardSize(r.type.id, title, content, editor.getShapeGeometry(shape).bounds.w);
    if (r.node?.type === "EVD") size.h += SOURCE_STRIP_H;
  }
  const from = { convertedFrom: shape.type, ...(r.label ? { label: r.label } : {}), ...(r.mark ? { mark: r.mark } : {}) };
  editor.createShape<DiscourseNodeShape>({
    id,
    type: DISCOURSE_NODE_SHAPE,
    parentId: shape.parentId,
    x: shape.x,
    y: shape.y,
    rotation: shape.rotation,
    index: shape.index,
    // A label can carry a draft's status: GAP converts to a Request with status "candidate". A list
    // node's card has none of its own: it shows the node from the list.
    props: { ...size, nodeId, title, content, ...typeProps(r.type), assetId, status: !r.node && r.label ? statusForLabel(r.label, r.type.id) : "" },
    meta: {
      ...withoutKind(shape.meta),
      ...(r.node
        ? { dgLinked: { convertedBy: userName(editor), convertedAt: new Date().toISOString(), ...from, text: r.text } }
        : provenance(editor, from)),
    },
  });
  for (const binding of editor.getBindingsToShape<TLArrowBinding>(shape.id, "arrow")) {
    editor.updateBinding({ ...binding, toId: id });
  }
  editor.deleteShapes([shape.id]);
  return { shapeId: id, nodeId, linked: Boolean(r.node) };
}

function withoutKind(meta: TLShape["meta"]) {
  const rest = { ...meta };
  delete rest.dgKind;
  return rest;
}

/** What `shape` becomes as a card of list node `node`. */
function asListNode(editor: Editor, shape: TLShape, node: GraphNode, index: GraphIndex, types: GraphNodeType[]): Replacement {
  const card = TEXT_SHAPES.has(shape.type) ? readCard(editor, shape, types) : null;
  return {
    node,
    type: listNodeType(index, node),
    label: card?.label?.code ?? null,
    mark: card?.mark ?? null,
    text: TEXT_SHAPES.has(shape.type) ? shapeLines(editor, shape).trim() : "",
  };
}

/** Convert one shape into a new draft node of `type`. One undo step. */
export function convertToNode(editor: Editor, shape: TLShape, type: GraphNodeType, types: GraphNodeType[]) {
  let r: Replacement;
  if (shape.type === "image") {
    r = { node: null, type, title: ((shape as TLImageShape).props.altText ?? "").trim(), detail: "", label: null, mark: null };
  } else {
    const card = readCard(editor, shape, types);
    r = { node: null, type, title: card.title, detail: card.detail, label: card.label?.code ?? null, mark: card.mark };
  }
  editor.markHistoryStoppingPoint("convert to node");
  let out!: ReturnType<typeof replaceWithNode>;
  editor.run(() => {
    out = replaceWithNode(editor, shape, r);
    editor.select(out.shapeId);
  });
  return out;
}

/** Replace one shape with a card of the list node it stands for (`listNodeFor`). One undo step. */
export function convertToListNode(editor: Editor, shape: TLShape, node: GraphNode, index: GraphIndex, types: GraphNodeType[]) {
  const r = asListNode(editor, shape, node, index, types);
  editor.markHistoryStoppingPoint("convert to list node");
  let out!: ReturnType<typeof replaceWithNode>;
  editor.run(() => {
    out = replaceWithNode(editor, shape, r);
    editor.select(out.shapeId);
  });
  return out;
}

/** Shapes among `shapes` whose label names a type, with that type. */
export function labelledShapes(editor: Editor, shapes: TLShape[], types: GraphNodeType[]) {
  const out: ({ shape: TLShape } & NonNullable<ReturnType<typeof labelledType>>)[] = [];
  for (const shape of shapes) {
    if (shape.isLocked) continue;
    const l = labelledType(editor, shape, types);
    if (l) out.push({ shape, ...l });
  }
  return out;
}

/**
 * Convert every labelled card in `shapes`. A card that stands for a node in the room's node list
 * (`listNodeFor`) becomes a card of that node, whatever its label says: the id is the database's
 * own. The rest become drafts of their label's type. One undo step.
 */
export function convertLabelled(editor: Editor, shapes: TLShape[], types: GraphNodeType[], index: GraphIndex | null) {
  const todo = labelledShapes(editor, shapes, types);
  if (!todo.length) return { made: [] as TLShapeId[], linked: 0 };
  editor.markHistoryStoppingPoint("convert labelled cards");
  const made: TLShapeId[] = [];
  let linked = 0;
  editor.run(() => {
    for (const { shape, type, title, detail, label, mark } of todo) {
      const node = listNodeFor(shape, index);
      const r: Replacement =
        node && index ? asListNode(editor, shape, node, index, types) : { node: null, type, title, detail, label, mark };
      const out = replaceWithNode(editor, shape, r);
      made.push(out.shapeId);
      if (out.linked) linked++;
    }
    editor.select(...made);
  });
  return { made, linked };
}

/* ------------------------------------------------------------------------------------------- */
/* Editing drafts                                                                               */
/* ------------------------------------------------------------------------------------------- */

/** Every card showing draft `nodeId`, on any page (copies of a card share its node id). */
export function draftShapes(editor: Editor, nodeId: string): DiscourseNodeShape[] {
  const out: DiscourseNodeShape[] = [];
  for (const page of editor.getPages()) {
    for (const id of editor.getPageShapeIds(page.id)) {
      const s = editor.getShape(id);
      if (s?.type === DISCOURSE_NODE_SHAPE && (s as DiscourseNodeShape).props.nodeId === nodeId) out.push(s as DiscourseNodeShape);
    }
  }
  return out;
}

const CHANGE_NAME = (c: DraftChange) =>
  c.type ? "change node type" : c.status !== undefined ? "change node status" : c.content !== undefined ? "edit node text" : "rename node";

export interface DraftChange {
  title?: string;
  content?: string;
  type?: GraphNodeType;
  status?: string;
}

/** Change a draft's title, free text, type or status on every card that shows it. One undo step. */
export function updateDraft(editor: Editor, nodeId: string, change: DraftChange) {
  const shapes = draftShapes(editor, nodeId);
  if (!shapes.length) return;
  editor.markHistoryStoppingPoint(CHANGE_NAME(change));
  editor.run(() => {
    for (const s of shapes) {
      const props: Partial<DiscourseNodeShape["props"]> = change.type ? typeProps(change.type) : {};
      if (change.status !== undefined) props.status = change.status;
      if (change.title !== undefined) props.title = change.title;
      if (change.content !== undefined) props.content = change.content;
      if (change.title !== undefined || change.content !== undefined) {
        // A text card grows to fit longer text; it never shrinks what someone sized.
        const title = change.title ?? s.props.title;
        const content = change.content ?? s.props.content;
        if (!s.props.assetId && !s.props.expanded) props.h = Math.max(s.props.h, textCardSize(s.props.nodeType, title, content, s.props.w).h);
      }
      editor.updateShape<DiscourseNodeShape>({ id: s.id, type: DISCOURSE_NODE_SHAPE, props });
    }
  });
}
