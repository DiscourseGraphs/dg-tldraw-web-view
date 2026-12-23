import type { TLImageAsset, TLImageShape, TLShape, TLArrowBinding, Editor } from "tldraw";
import { DISCOURSE_NODE_SHAPE, isDraftNodeId, type DiscourseNodeShape, type GraphNode, type GraphNodeType, type GroundingImage } from "@dg/shared";
import { figureCardHeight, listCardHeight, textCardSize } from "./cardSize";
import { draftShapes } from "./nodeShapes";

/*
 * Key figures: the one image a node's card shows above its statement, as "key image" does in the
 * Discourse Graph plugins. It is either the node's own (from the node list) or an image put on the
 * card here, which wins. Whether a card shows it is kept in the card's meta, so it syncs with the
 * room without a change to the shape's schema; a card made before key figures has none there, and
 * looks as it did.
 */

export interface KeyFigure {
  src: string;
  kind: Exclude<GroundingImage["kind"], "quote">;
  /** Short, e.g. "Table 7, p. 18". */
  label: string;
  caption: string | null;
}

/* ------------------------------------------------------------------------------------------- */
/* A node's own key figure                                                                      */
/* ------------------------------------------------------------------------------------------- */

/** Where an export names a node's key figure itself. Unknown JSON-LD keys land in `extras`. */
const EXPLICIT = ["keyFigure", "image", "schema:image", "https://schema.org/image", "http://schema.org/image"];

const kindOf = (label: string): KeyFigure["kind"] => (/^\s*table\b/i.test(label) ? "table" : /^\s*fig(ure|\.|\b)/i.test(label) ? "figure" : "other");

/** An image address the card can load, or null. Relative ones resolve against the node's page. */
function imageUrl(raw: unknown, node: GraphNode): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const src = raw.trim();
  if (/^(https?:\/\/|data:image\/)/i.test(src)) return src;
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return null;
  if (!node.url) return src.startsWith("/") ? src : null;
  try {
    return new URL(src, node.url).href;
  } catch {
    return null;
  }
}

function explicitFigure(node: GraphNode): KeyFigure | null {
  for (const key of EXPLICIT) {
    const value = node.extras[key];
    const first: unknown = Array.isArray(value) ? value[0] : value;
    const o = first && typeof first === "object" ? (first as Record<string, unknown>) : { url: first };
    const src = imageUrl(o.url ?? o.src ?? o.contentUrl ?? o["@id"], node);
    if (!src) continue;
    const label = [o.label, o.name, o.alt].find((v): v is string => typeof v === "string" && Boolean(v.trim())) ?? "Key figure";
    return { src, kind: label === "Key figure" ? "figure" : kindOf(label), label, caption: typeof o.caption === "string" ? o.caption : null };
  }
  return null;
}

/** Images in a node's markdown: `![alt](src "title")` and `<img>`, in order. */
function markdownImages(md: string): { src: string; alt: string }[] {
  const out: { src: string; alt: string }[] = [];
  for (const m of md.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|<img\b[^>]*>/gi)) {
    if (m[2]) out.push({ src: m[2], alt: m[1].trim() });
    else {
      const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(m[0])?.[1];
      if (src) out.push({ src, alt: /\balt\s*=\s*["']([^"']*)["']/i.exec(m[0])?.[1]?.trim() ?? "" });
    }
  }
  return out;
}

const found = new WeakMap<GraphNode, KeyFigure | null>();

/**
 * The node's own key figure: the one it names, else its first table or figure, else the first image
 * in its text. A crop of a quote is never one: it shows words, not data.
 */
export function keyFigureOf(node: GraphNode): KeyFigure | null {
  const cached = found.get(node);
  if (cached !== undefined) return cached;
  let figure = explicitFigure(node);
  if (!figure) {
    const g = node.grounding.find((i) => i.kind === "table" || i.kind === "figure") ?? node.grounding.find((i) => i.kind === "other");
    if (g) figure = { src: g.url, kind: g.kind as KeyFigure["kind"], label: g.label, caption: g.caption };
  }
  if (!figure) {
    const quotes = new Set(node.grounding.filter((i) => i.kind === "quote").map((i) => i.url));
    for (const { src: raw, alt } of markdownImages(node.content)) {
      const src = imageUrl(raw, node);
      if (!src || quotes.has(src) || quotes.has(raw)) continue;
      figure = { src, kind: kindOf(alt), label: alt || "Image", caption: null };
      break;
    }
  }
  found.set(node, figure);
  return figure;
}

/** Evidence shows its key figure when it is first placed; other types can be asked to. */
export const showsKeyFigure = (type: GraphNodeType | undefined) => type?.id === "EVD" || /[#/]Evidence$/.test(type?.baseType ?? "");

/* ------------------------------------------------------------------------------------------- */
/* The figure on a card                                                                         */
/* ------------------------------------------------------------------------------------------- */

const META_KEY = "dgKeyFigure";

/** Kept on the card. The figure is a snapshot, so an export or a room without the list can draw it. */
interface Saved {
  shown: boolean;
  figure?: KeyFigure;
  /** Height over width, once someone has loaded the image. */
  aspect?: number;
}

function readSaved(shape: DiscourseNodeShape): Saved | null {
  const raw = shape.meta[META_KEY] as unknown;
  return raw && typeof raw === "object" && typeof (raw as Saved).shown === "boolean" ? (raw as Saved) : null;
}

/** For `meta` in createShape and updateShape. */
export function savedFigure(shown: boolean, figure: KeyFigure | null, aspect?: number | null) {
  // An image held inside the list as data would copy itself into every card.
  const snapshot = figure && !figure.src.startsWith("data:") ? { figure: { ...figure } } : {};
  return { [META_KEY]: { shown, ...snapshot, ...(aspect ? { aspect } : {}) } };
}

export interface CardFigure {
  /** The node's own figure. An image put on the card (`assetId`) is shown instead of it. */
  own: KeyFigure | null;
  /** There is something to show: an attached image or the node's own figure. */
  available: boolean;
  shown: boolean;
  aspect: number | null;
  /** The snapshot panel under the statement is open. */
  panelOpen: boolean;
}

export function cardFigure(shape: DiscourseNodeShape, node: GraphNode | undefined): CardFigure {
  const saved = readSaved(shape);
  const own = node ? keyFigureOf(node) : (saved?.figure ?? null);
  const { assetId, showFigure } = shape.props;
  const available = Boolean(assetId || own);
  // Before key figures, a table or figure opened under the statement. A card left like that shows
  // it in the new place, at the size it already has.
  const wasOpen = !saved && !assetId && showFigure && Boolean(own);
  return {
    own,
    available,
    shown: available && (saved ? saved.shown : Boolean(assetId) || wasOpen),
    aspect: saved?.aspect ?? null,
    panelOpen: showFigure && !wasOpen,
  };
}

/* ------------------------------------------------------------------------------------------- */
/* Image sizes                                                                                  */
/* ------------------------------------------------------------------------------------------- */

const aspects = new Map<string, Promise<number | null>>();
const known = new Map<string, number>();

/** Height over width of the image at `src`, or null if it doesn't load. */
export function imageAspect(src: string): Promise<number | null> {
  let p = aspects.get(src);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const aspect = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : null;
        if (aspect) known.set(src, aspect);
        resolve(aspect);
      };
      img.onerror = () => {
        aspects.delete(src); // so a later try can succeed
        resolve(null);
      };
      img.src = src;
    });
    aspects.set(src, p);
  }
  return p;
}

/** The size of an image this page has already loaded. */
export const knownAspect = (src: string) => known.get(src) ?? null;

function assetAspect(editor: Editor, assetId: DiscourseNodeShape["props"]["assetId"]): number | null {
  const p = assetId ? editor.getAsset<TLImageAsset>(assetId)?.props : undefined;
  return p?.w && p.h ? p.h / p.w : null;
}

/** The height a card has when nothing on it is opened out, with or without its figure. */
export function restingHeight(editor: Editor, shape: DiscourseNodeShape, node: GraphNode | undefined, shown: boolean): number {
  const { w, nodeType, title, content, assetId } = shape.props;
  const draft = isDraftNodeId(shape.props.nodeId);
  if (!shown) return draft ? textCardSize(nodeType, title, content, w).h : listCardHeight(nodeType);
  const { own, aspect } = cardFigure(shape, node);
  return figureCardHeight({
    w,
    title: node?.label ?? title,
    content: draft ? content : "",
    aspect: assetId ? assetAspect(editor, assetId) : own ? (knownAspect(own.src) ?? aspect) : null,
    attached: Boolean(assetId),
    node,
  });
}

/* ------------------------------------------------------------------------------------------- */
/* Showing, hiding and attaching                                                                */
/* ------------------------------------------------------------------------------------------- */

/**
 * Once the figure of a card made or opened here has loaded, close the card up around it. Only this
 * client does it, only if nobody resized the card meanwhile, and it isn't an undo step of its own.
 */
export function fitToFigure(editor: Editor, id: DiscourseNodeShape["id"], figure: KeyFigure, node: GraphNode | undefined) {
  const before = editor.getShape<DiscourseNodeShape>(id)?.props;
  void imageAspect(figure.src).then((aspect) => {
    const shape = editor.getShape<DiscourseNodeShape>(id);
    if (!shape || !before || shape.props.w !== before.w || shape.props.h !== before.h) return;
    if (shape.props.assetId || !cardFigure(shape, node).shown) return;
    // An image that doesn't load leaves an ordinary text card.
    const shown = aspect !== null;
    editor.run(
      () =>
        editor.updateShape<DiscourseNodeShape>({
          id,
          type: DISCOURSE_NODE_SHAPE,
          props: { h: restingHeight(editor, shape, node, shown) },
          meta: savedFigure(shown, figure, aspect),
        }),
      { history: "ignore" },
    );
  });
}

/** Show or hide a card's key figure. One undo step. */
export function setKeyFigureShown(editor: Editor, shape: DiscourseNodeShape, node: GraphNode | undefined, shown: boolean) {
  const { own, aspect, panelOpen } = cardFigure(shape, node);
  editor.markHistoryStoppingPoint(shown ? "show key figure" : "hide key figure");
  editor.updateShape<DiscourseNodeShape>({
    id: shape.id,
    type: DISCOURSE_NODE_SHAPE,
    props: { h: restingHeight(editor, shape, node, shown), showFigure: panelOpen },
    meta: savedFigure(shown, own, aspect),
  });
  if (shown && own && !shape.props.assetId) fitToFigure(editor, shape.id, own, node);
}

/** An image and a node's card, selected together: what "Use image as key figure" acts on. */
export function imageAndCard(shapes: TLShape[]): { image: TLImageShape; card: DiscourseNodeShape } | null {
  if (shapes.length !== 2) return null;
  const image = shapes.find((s): s is TLImageShape => s.type === "image");
  const card = shapes.find((s): s is DiscourseNodeShape => s.type === DISCOURSE_NODE_SHAPE);
  return image?.props.assetId && card && !image.isLocked && !card.isLocked ? { image, card } : null;
}

/**
 * The cards an image goes on. A draft is its cards, so every copy gets it, as with its title. An
 * imported node belongs to its list, so only this card changes.
 */
const cardsOf = (editor: Editor, card: DiscourseNodeShape) => (isDraftNodeId(card.props.nodeId) ? draftShapes(editor, card.props.nodeId) : [card]);

/**
 * Move an image from the canvas onto a card as its key figure. Arrows to the image go to the card.
 * No undo stopping point: a drag already has one, and the menu marks its own.
 */
export function attachImage(editor: Editor, image: TLImageShape, card: DiscourseNodeShape, node: GraphNode | undefined) {
  const { assetId } = image.props;
  if (!assetId) return;
  editor.run(() => {
    for (const s of cardsOf(editor, card)) {
      const next = { ...s, props: { ...s.props, assetId } };
      const { own, aspect, panelOpen } = cardFigure(s, node);
      editor.updateShape<DiscourseNodeShape>({
        id: s.id,
        type: DISCOURSE_NODE_SHAPE,
        props: { assetId, h: restingHeight(editor, next, node, true), showFigure: panelOpen },
        meta: savedFigure(true, own, aspect),
      });
    }
    for (const binding of editor.getBindingsToShape<TLArrowBinding>(image.id, "arrow")) {
      const ends = editor.getBindingsFromShape<TLArrowBinding>(binding.fromId, "arrow");
      // An arrow between the image and the card would now point from the card to itself.
      if (ends.some((b) => b.toId === card.id)) editor.deleteShapes([binding.fromId]);
      else editor.updateBinding({ ...binding, toId: card.id });
    }
    editor.deleteShapes([image.id]);
    editor.select(card.id);
  });
}

/** Take an attached image off its card and put it beside the card. The node's own figure, if any, shows again. */
export function detachImage(editor: Editor, card: DiscourseNodeShape, node: GraphNode | undefined) {
  const { assetId } = card.props;
  const asset = assetId ? editor.getAsset<TLImageAsset>(assetId) : undefined;
  const bounds = editor.getShapePageBounds(card.id);
  if (!assetId) return;
  editor.markHistoryStoppingPoint("take image off card");
  editor.run(() => {
    for (const s of cardsOf(editor, card)) {
      const next = { ...s, props: { ...s.props, assetId: null } };
      const { own, aspect, shown, panelOpen } = cardFigure(s, node);
      const still = shown && Boolean(own);
      editor.updateShape<DiscourseNodeShape>({
        id: s.id,
        type: DISCOURSE_NODE_SHAPE,
        props: { assetId: null, h: restingHeight(editor, next, node, still), showFigure: panelOpen },
        meta: savedFigure(still, own, aspect),
      });
      if (still && own) fitToFigure(editor, s.id, own, node);
    }
    if (asset && bounds) {
      const w = Math.min(asset.props.w || 320, 320);
      const h = w * (assetAspect(editor, assetId) ?? 0.62);
      editor.createShape<TLImageShape>({ type: "image", x: bounds.maxX + 40, y: bounds.minY, props: { assetId, w, h } });
    }
  });
}
