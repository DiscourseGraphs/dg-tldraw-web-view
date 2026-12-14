import { Box, PageRecordType, createShapeId, type Editor, type TLPage, type TLPageId, type TLShapeId } from "tldraw";
import {
  DEFAULT_SUBPAGE_ACCENT,
  DEFAULT_SUBPAGE_SIZE,
  SUBPAGE_SHAPE,
  type NestedPageMeta,
  type SubpageShape,
} from "@dg/shared";

/**
 * Sub-canvases: a page can hold portals into further pages, to any depth. tldraw pages stay flat
 * siblings (the page menu still lists them all); the hierarchy lives in `page.meta.dgNested`
 * (lineage, on the child) and in the portal's `targetPageId` (forward pointer), the same model as
 * the nested-pages prototype for tldraw desktop.
 */

/** Lineage walks stop here, so a cycle written by a script can't hang the UI. */
const MAX_DEPTH = 16;

export function parentPageIdOf(page: TLPage | undefined): TLPageId | null {
  const nested = (page?.meta as { dgNested?: Partial<NestedPageMeta> } | undefined)?.dgNested;
  return typeof nested?.parentPageId === "string" ? (nested.parentPageId as TLPageId) : null;
}

/** Root first, current page last. A missing parent ends the chain, which makes its child a root. */
export function lineage(editor: Editor, pageId: TLPageId = editor.getCurrentPageId()): TLPage[] {
  const chain: TLPage[] = [];
  const seen = new Set<string>();
  let page = editor.getPage(pageId);
  while (page && !seen.has(page.id) && chain.length < MAX_DEPTH) {
    seen.add(page.id);
    chain.unshift(page);
    const parent = parentPageIdOf(page);
    page = parent ? editor.getPage(parent) : undefined;
  }
  return chain;
}

/**
 * The one way to go into a sub-canvas: portal header, double-click, breadcrumb and back button all
 * come through here. Going down always fits the page to the screen. Going up (`fit: "if-lost"`)
 * keeps the camera you left there, unless none of the page would be on screen.
 */
export function enterPage(editor: Editor, pageId: TLPageId, opts: { fit?: "always" | "if-lost" } = {}) {
  if (!editor.getPage(pageId) || pageId === editor.getCurrentPageId()) return;
  editor.setCurrentPage(pageId);
  const bounds = editor.getCurrentPageBounds();
  if (!bounds) return;
  if (opts.fit === "if-lost" && Box.Collides(editor.getViewportPageBounds(), bounds)) return;
  editor.zoomToBounds(bounds, { inset: 80, animation: { duration: 200 } });
}

function plainText(editor: Editor, id: TLShapeId): string {
  const shape = editor.getShape(id);
  if (!shape) return "";
  const props = shape.props as { title?: unknown; name?: unknown; text?: unknown };
  if (typeof props.title === "string" && props.title) return props.title;
  if (typeof props.name === "string" && props.name) return props.name;
  if (typeof props.text === "string") return props.text;
  return editor.getShapeUtil(shape).getText(shape) ?? "";
}

function assertRoomForPage(editor: Editor) {
  // createPage silently does nothing at the cap, which would leave a portal pointing nowhere.
  if (editor.getPages().length >= editor.options.maxPages) {
    throw new Error(`This canvas already has ${editor.options.maxPages} pages, the most it can hold.`);
  }
}

/** Create a child page of the current page, and its portal on the current page. Not undoable apart. */
function createPageAndPortal(
  editor: Editor,
  opts: { title: string; subtitle?: string; accent?: string; x: number; y: number; w?: number; h?: number },
): { pageId: TLPageId; portalId: TLShapeId } {
  const here = editor.getCurrentPageId();
  const pageId = PageRecordType.createId();
  const portalId = createShapeId();
  const meta: NestedPageMeta = { parentPageId: here, ownerShapeId: portalId };
  editor.createPage({ id: pageId, name: opts.title.slice(0, 80), meta: { dgNested: { ...meta } } });
  // createPage renames duplicates ("Study A" → "Study A 1"); the portal shows what the page got.
  const name = editor.getPage(pageId)?.name ?? opts.title;
  editor.createShape<SubpageShape>({
    id: portalId,
    type: SUBPAGE_SHAPE,
    // An explicit page parent, so a portal made over a frame is not captured by it.
    parentId: here,
    x: opts.x,
    y: opts.y,
    props: {
      w: opts.w ?? DEFAULT_SUBPAGE_SIZE.w,
      h: opts.h ?? DEFAULT_SUBPAGE_SIZE.h,
      title: name,
      subtitle: opts.subtitle ?? "",
      targetPageId: pageId,
      accent: opts.accent ?? DEFAULT_SUBPAGE_ACCENT,
    },
  });
  return { pageId, portalId };
}

/** An empty sub-canvas, its portal centred on `at` (default: the middle of the screen). */
export function addEmptySubpage(editor: Editor, at = editor.getViewportPageBounds().center) {
  assertRoomForPage(editor);
  editor.markHistoryStoppingPoint("add sub-canvas");
  let portalId: TLShapeId | null = null;
  editor.run(() => {
    ({ portalId } = createPageAndPortal(editor, {
      title: "Sub-canvas",
      x: at.x - DEFAULT_SUBPAGE_SIZE.w / 2,
      y: at.y - DEFAULT_SUBPAGE_SIZE.h / 2,
    }));
  });
  if (portalId) editor.select(portalId);
}

/**
 * Collapse the selection into a sub-canvas: the shapes move to a new child page (same positions),
 * and a portal takes their place. Arrows with both ends inside go with them; arrows from outside
 * that pointed at a moved shape are re-attached to the portal, so the relation survives at the
 * coarser scale.
 */
export function makeSubpageFromSelection(editor: Editor) {
  const selected = editor.getSelectedShapeIds().filter((id) => editor.getShape(id)?.type !== undefined);
  if (!selected.length) return;
  const bounds = editor.getSelectionPageBounds();
  if (!bounds) return;
  assertRoomForPage(editor);

  const inside = new Set<TLShapeId>();
  for (const id of selected) {
    inside.add(id);
    for (const d of editor.getShapeAndDescendantIds([id])) inside.add(d);
  }
  const moving = new Set<TLShapeId>(selected);
  const reattach: { arrowId: TLShapeId; terminal: "start" | "end" }[] = [];
  for (const id of inside) {
    for (const b of editor.getBindingsToShape(id, "arrow")) {
      const arrowId = b.fromId;
      if (inside.has(arrowId)) continue;
      const ends = editor.getBindingsFromShape(arrowId, "arrow");
      if (ends.every((e) => inside.has(e.toId))) moving.add(arrowId);
      else reattach.push({ arrowId, terminal: (b.props as { terminal: "start" | "end" }).terminal });
    }
  }

  const title =
    (selected.length === 1 ? plainText(editor, selected[0]).replace(/\s+/g, " ").trim() : "").slice(0, 60) || "Sub-canvas";
  const here = editor.getCurrentPageId();
  const camera = editor.getCamera();
  const w = Math.max(bounds.w, 320);
  const h = Math.max(bounds.h, 220);

  editor.markHistoryStoppingPoint("make sub-canvas");
  editor.run(() => {
    const { pageId, portalId } = createPageAndPortal(editor, {
      title,
      x: bounds.center.x - w / 2,
      y: bounds.center.y - h / 2,
      w,
      h,
    });
    editor.moveShapesToPage([...moving], pageId);
    // moveShapesToPage follows the shapes to their new page; stay where the user was.
    editor.setCurrentPage(here);
    editor.setCamera(camera);
    for (const { arrowId, terminal } of reattach) {
      if (!editor.getShape(arrowId)) continue;
      editor.createBinding({
        type: "arrow",
        fromId: arrowId,
        toId: portalId,
        props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: "none" },
      });
    }
    editor.select(portalId);
  });
}

/** Rename a sub-canvas: its page and the portal header together. */
export function renameSubpage(editor: Editor, portal: SubpageShape, name: string) {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!clean) return;
  editor.run(() => {
    if (editor.getPage(portal.props.targetPageId as TLPageId)) {
      editor.updatePage({ id: portal.props.targetPageId as TLPageId, name: clean });
    }
    editor.updateShape<SubpageShape>({ id: portal.id, type: SUBPAGE_SHAPE, props: { title: clean } });
  });
}

export function selectedPortal(editor: Editor): SubpageShape | null {
  const only = editor.getOnlySelectedShape();
  return only?.type === SUBPAGE_SHAPE ? (only as SubpageShape) : null;
}
