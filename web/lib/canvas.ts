import { createShapeId, type Editor, type TLShapeId, type VecLike } from "tldraw";
import { DISCOURSE_NODE_SHAPE, defaultNodeShapeSize, type DiscourseNodeShape, type GraphNode } from "@dg/shared";
import type { GraphIndex } from "./graph";

/** Every discourse-node shape on the current page, grouped by node id (a node can be placed more than once). */
export function nodeShapesOnPage(editor: Editor): Map<string, DiscourseNodeShape[]> {
  const out = new Map<string, DiscourseNodeShape[]>();
  for (const s of editor.getCurrentPageShapes()) {
    if (s.type === DISCOURSE_NODE_SHAPE) {
      const shape = s as DiscourseNodeShape;
      const list = out.get(shape.props.nodeId);
      if (list) list.push(shape);
      else out.set(shape.props.nodeId, [shape]);
    }
  }
  return out;
}

/** Centre the camera on a shape and select it. */
export function jumpToShape(editor: Editor, id: TLShapeId) {
  const bounds = editor.getShapePageBounds(id);
  if (!bounds) return;
  editor.centerOnPoint(bounds.center, { animation: { duration: 250 } });
  editor.select(id);
}

/**
 * Place a node on the canvas. `at` centres the card on a page point (drag and drop); `near` puts its
 * top-left corner there; otherwise it lands at the viewport centre, staggered so repeated inserts
 * don't stack exactly.
 */
export function addNodeShape(
  editor: Editor,
  index: GraphIndex,
  node: GraphNode,
  opts: { at?: VecLike; near?: VecLike; select?: boolean } = {},
): TLShapeId {
  const type = index.typesById.get(node.type);
  const { w, h } = defaultNodeShapeSize(node.type);
  let x: number, y: number;
  if (opts.at) {
    x = opts.at.x - w / 2;
    y = opts.at.y - h / 2;
  } else if (opts.near) {
    x = opts.near.x;
    y = opts.near.y;
  } else {
    const c = editor.getViewportPageBounds().center;
    const n = editor.getCurrentPageShapes().length % 8;
    x = c.x - w / 2 + n * 24;
    y = c.y - h / 2 + n * 24;
  }
  const id = createShapeId();
  editor.createShape<DiscourseNodeShape>({
    id,
    type: DISCOURSE_NODE_SHAPE,
    x,
    y,
    props: {
      w,
      h,
      nodeId: node.id,
      title: node.label,
      // An imported node's text stays in the node store; the card reads it from there.
      content: "",
      nodeType: node.type,
      typeLabel: type?.label ?? node.type,
      color: type?.color ?? "#374151",
      expanded: false,
      showFigure: false,
      figureIndex: 0,
      showQuality: false,
      assetId: null,
      status: "",
    },
  });
  if (opts.select !== false) editor.select(id);
  return id;
}

/** Place several nodes in a grid centred on the viewport, then select them all. */
export function addNodeShapes(editor: Editor, index: GraphIndex, nodes: GraphNode[]) {
  if (!nodes.length) return;
  const gap = 24;
  const sizes = nodes.map((n) => defaultNodeShapeSize(n.type));
  const cw = Math.max(...sizes.map((s) => s.w)) + gap;
  const ch = Math.max(...sizes.map((s) => s.h)) + gap;
  const cols = Math.min(nodes.length, 4);
  const rows = Math.ceil(nodes.length / cols);
  const c = editor.getViewportPageBounds().center;
  const x0 = c.x - (cols * cw - gap) / 2;
  const y0 = c.y - (rows * ch - gap) / 2;
  const ids = nodes.map((n, i) =>
    addNodeShape(editor, index, n, { near: { x: x0 + (i % cols) * cw, y: y0 + Math.floor(i / cols) * ch }, select: false }),
  );
  editor.select(...ids);
}

/**
 * Place a copy of `node` to the right of the (first) shape showing `anchorNodeId`, stacked below
 * earlier siblings, or at the viewport centre when the anchor is not on the canvas.
 */
export function addNodeShapeNextTo(editor: Editor, index: GraphIndex, node: GraphNode, anchorNodeId: string | null) {
  const existing = nodeShapesOnPage(editor);
  const anchor = anchorNodeId ? existing.get(anchorNodeId)?.[0] : undefined;
  if (!anchor) return addNodeShape(editor, index, node);
  const bounds = editor.getShapePageBounds(anchor.id);
  if (!bounds) return addNodeShape(editor, index, node);
  const column = bounds.maxX + 60;
  const below = [...existing.values()]
    .flat()
    .filter((s) => Math.abs(s.x - column) < 1)
    .reduce((y, s) => Math.max(y, (editor.getShapePageBounds(s.id)?.maxY ?? y) + 24), bounds.minY);
  return addNodeShape(editor, index, node, { near: { x: column, y: below } });
}

/** "Show on canvas": jump to the node's first card, or place it when it isn't on the canvas yet. */
export function showNodeOnCanvas(editor: Editor, index: GraphIndex, node: GraphNode, anchorNodeId: string | null) {
  const first = nodeShapesOnPage(editor).get(node.id)?.[0];
  if (first) {
    jumpToShape(editor, first.id);
    return first.id;
  }
  return addNodeShapeNextTo(editor, index, node, anchorNodeId);
}
