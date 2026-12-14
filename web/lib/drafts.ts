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
  type GraphNodeType,
} from "@dg/shared";
import { labelCodes, readLabel, statusForLabel, typeForCode } from "./nodeTypes";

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

/** Who made a draft and when. Kept in the shape's meta, so a later export can credit them. */
function provenance(editor: Editor, extra: Record<string, unknown> = {}) {
  const name = editor.user.getName();
  return { dgDraft: { createdBy: name && name !== "New user" ? name : null, createdAt: new Date().toISOString(), ...extra } };
}

const CARD_HEADER_H = 28;
const LINE_H = 19;

/**
 * A text card big enough for its title (to eight lines; longer titles get "Show more"). `width`
 * keeps the width of the shape a card replaces (240 to 480), so a converted board keeps its layout;
 * the card is never taller than its title needs, so it can't run into what was below.
 */
function textCardSize(nodeType: string, title: string, width?: number) {
  const base = defaultNodeShapeSize(nodeType);
  const w = width ? Math.min(480, Math.max(240, width)) : base.w;
  const lines = Math.min(8, Math.max(1, Math.ceil((title.length * 7.4) / (w - 22))));
  return { w, h: Math.max(width ? 80 : base.h, CARD_HEADER_H + 22 + lines * LINE_H) };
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
    props: { w, h, nodeId, title, ...typeProps(type), assetId: null, status: "" },
    meta: provenance(editor),
  });
  editor.select(id);
  return { shapeId: id, nodeId };
}

/* ------------------------------------------------------------------------------------------- */
/* Converting what is already on the canvas                                                     */
/* ------------------------------------------------------------------------------------------- */

const TEXT_SHAPES = new Set(["note", "text", "geo"]);

/** The plain text of a sticky, text or geo shape, whitespace collapsed. */
export function shapeText(editor: Editor, shape: TLShape): string {
  const props = shape.props as { richText?: Parameters<typeof renderPlaintextFromRichText>[1] };
  if (!props.richText) return "";
  return renderPlaintextFromRichText(editor, props.richText).replace(/\s+/g, " ").trim();
}

/** Stickies and text boxes, shapes with a label, and images can become nodes. */
export function isConvertible(editor: Editor, shape: TLShape | null | undefined): shape is TLShape {
  if (!shape || shape.isLocked) return false;
  if (shape.type === "image") return Boolean((shape as TLImageShape).props.assetId);
  if (!TEXT_SHAPES.has(shape.type)) return false;
  return shape.type !== "geo" || shapeText(editor, shape).length > 0;
}

/** The type a card's own label asks for ("EVD - …", or `meta.dgKind`), the label, and the text without it. */
export function labelledType(
  editor: Editor,
  shape: TLShape,
  types: GraphNodeType[],
): { type: GraphNodeType; title: string; label: string } | null {
  if (!TEXT_SHAPES.has(shape.type)) return null;
  const label = readLabel(shapeText(editor, shape), shape.meta, labelCodes(types));
  const type = label && typeForCode(types, label.code);
  return type ? { type, title: label.rest.trim(), label: label.code } : null;
}

/**
 * Replace `shape` with a draft node of `type` where it stands: same parent (a card in a frame stays
 * in the frame), position, rotation and z-order, and about the same size. Text becomes the title
 * (minus its label, when it had one); an image shows on the card. Arrows attached to the old shape
 * move to the new card. The old shape's meta (e.g. a board script's source key) is kept, except its
 * label (`dgKind`), which is recorded as where the node came from instead. No undo stopping point:
 * callers mark one, so a bulk conversion undoes in one step.
 */
function replaceWithNode(
  editor: Editor,
  shape: TLShape,
  type: GraphNodeType,
  title: string,
  label: string | null,
): { shapeId: TLShapeId; nodeId: string } {
  const id = createShapeId();
  const nodeId = newDraftNodeId();
  let size: { w: number; h: number };
  let assetId: TLImageShape["props"]["assetId"] = null;
  if (shape.type === "image") {
    const image = shape as TLImageShape;
    assetId = image.props.assetId;
    const asset = assetId ? editor.getAsset<TLImageAsset>(assetId) : undefined;
    const aspect = asset?.props.w && asset.props.h ? asset.props.h / asset.props.w : image.props.h / Math.max(1, image.props.w);
    size = imageCardSize(aspect, title);
  } else {
    size = textCardSize(type.id, title, editor.getShapeGeometry(shape).bounds.w);
  }
  editor.createShape<DiscourseNodeShape>({
    id,
    type: DISCOURSE_NODE_SHAPE,
    parentId: shape.parentId,
    x: shape.x,
    y: shape.y,
    rotation: shape.rotation,
    index: shape.index,
    // A label can carry a status: GAP converts to a Request with status "candidate".
    props: { ...size, nodeId, title, ...typeProps(type), assetId, status: label ? statusForLabel(label, type.id) : "" },
    meta: { ...withoutKind(shape.meta), ...provenance(editor, { convertedFrom: shape.type, ...(label ? { label } : {}) }) },
  });
  for (const binding of editor.getBindingsToShape<TLArrowBinding>(shape.id, "arrow")) {
    editor.updateBinding({ ...binding, toId: id });
  }
  editor.deleteShapes([shape.id]);
  return { shapeId: id, nodeId };
}

function withoutKind(meta: TLShape["meta"]) {
  const rest = { ...meta };
  delete rest.dgKind;
  return rest;
}

/** Convert one shape into a node of `type`. One undo step. */
export function convertToNode(editor: Editor, shape: TLShape, type: GraphNodeType, types: GraphNodeType[]) {
  const labelled = labelledType(editor, shape, types);
  const title =
    shape.type === "image"
      ? ((shape as TLImageShape).props.altText ?? "").trim()
      : labelled
        ? labelled.title
        : shapeText(editor, shape);
  editor.markHistoryStoppingPoint("convert to node");
  let out!: { shapeId: TLShapeId; nodeId: string };
  editor.run(() => {
    out = replaceWithNode(editor, shape, type, title, labelled?.label ?? null);
    editor.select(out.shapeId);
  });
  return out;
}

/** Shapes among `shapes` whose label names a type, with that type. */
export function labelledShapes(editor: Editor, shapes: TLShape[], types: GraphNodeType[]) {
  const out: { shape: TLShape; type: GraphNodeType; title: string; label: string }[] = [];
  for (const shape of shapes) {
    if (shape.isLocked) continue;
    const l = labelledType(editor, shape, types);
    if (l) out.push({ shape, ...l });
  }
  return out;
}

/** Convert every labelled card in `shapes` to a node of its label's type. One undo step. */
export function convertLabelled(editor: Editor, shapes: TLShape[], types: GraphNodeType[]) {
  const todo = labelledShapes(editor, shapes, types);
  if (!todo.length) return [];
  editor.markHistoryStoppingPoint("convert labelled cards");
  const made: TLShapeId[] = [];
  editor.run(() => {
    for (const { shape, type, title, label } of todo) made.push(replaceWithNode(editor, shape, type, title, label).shapeId);
    editor.select(...made);
  });
  return made;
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

/** Change a draft's title, type or status on every card that shows it. One undo step. */
export function updateDraft(editor: Editor, nodeId: string, change: { title?: string; type?: GraphNodeType; status?: string }) {
  const shapes = draftShapes(editor, nodeId);
  if (!shapes.length) return;
  editor.markHistoryStoppingPoint(change.type ? "change node type" : change.status !== undefined ? "change node status" : "rename node");
  editor.run(() => {
    for (const s of shapes) {
      const props: Partial<DiscourseNodeShape["props"]> = change.type ? typeProps(change.type) : {};
      if (change.status !== undefined) props.status = change.status;
      if (change.title !== undefined) {
        props.title = change.title;
        // A text card grows to fit a longer title; it never shrinks what someone sized.
        if (!s.props.assetId && !s.props.expanded) props.h = Math.max(s.props.h, textCardSize(s.props.nodeType, change.title, s.props.w).h);
      }
      editor.updateShape<DiscourseNodeShape>({ id: s.id, type: DISCOURSE_NODE_SHAPE, props });
    }
  });
}
