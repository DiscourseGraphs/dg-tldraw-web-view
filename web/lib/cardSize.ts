import { defaultNodeShapeSize, type GraphNode } from "@dg/shared";
import { readQuality } from "./quality";

/*
 * How big to make a card before it is drawn. The numbers follow the layout in
 * DiscourseNodeShapeUtil; the text ones are estimates, and text that doesn't fit gets "Show more".
 */

const CARD_HEADER_H = 28;
const LINE_H = 19;
const CONTENT_LINE_H = 16;
/** Above and below the title. */
const TITLE_PAD = 12;
const FIGURE_GAP = 8;
/** A row at the foot of an evidence card: its source, its quality signals. */
const STRIP_H = 27;
const FIGURE_MIN_H = 60;
/** The tallest a node's own figure is drawn when its card is made. A tall figure is shown whole, but smaller. */
const LIST_FIGURE_MAX_H = 240;
/** The same for an image somebody put on the card. */
const ATTACHED_FIGURE_MAX_H = 340;

export const FIGURE_CARD_W = 320;

/** Lines `text` takes on a card `w` wide, at `perChar` px a character, counting its own line breaks. */
function textLines(text: string, w: number, perChar: number, cap: number) {
  if (!text) return 0;
  let lines = 0;
  for (const para of text.split("\n")) lines += Math.max(1, Math.ceil((para.length * perChar) / (w - 22)));
  return Math.min(cap, lines);
}

const contentHeight = (content: string, w: number) => (content ? 6 + textLines(content, w, 6.6, 6) * CONTENT_LINE_H : 0);

/**
 * A text card big enough for its title (to eight lines) and the first lines of its free text; what
 * doesn't fit gets "Show more". `width` keeps the width of the shape a card replaces (240 to 480),
 * so a converted board keeps its layout; the card is never taller than its text needs, so it can't
 * run into what was below.
 */
export function textCardSize(nodeType: string, title: string, content = "", width?: number) {
  const base = defaultNodeShapeSize(nodeType);
  const w = width ? Math.min(480, Math.max(240, width)) : base.w;
  const lines = Math.max(1, textLines(title, w, 7.4, 8));
  return { w, h: Math.max(width ? 80 : base.h, CARD_HEADER_H + 22 + lines * LINE_H + contentHeight(content, w)) };
}

/** A card of a node in the node list, without a figure: one height per type. */
export const listCardHeight = (nodeType: string) => defaultNodeShapeSize(nodeType).h;

/**
 * A card with its key figure above the statement. `aspect` is the figure's height over width; while
 * that isn't known the card gets the most room a figure can take, so it only ever closes up.
 */
export function figureCardHeight(o: {
  w: number;
  title: string;
  content?: string;
  aspect: number | null;
  /** An image somebody put on the card, rather than the node's own. */
  attached?: boolean;
  /** The list node the card shows; evidence has rows at its foot. */
  node?: GraphNode;
}): number {
  const max = o.attached ? ATTACHED_FIGURE_MAX_H : LIST_FIGURE_MAX_H;
  const figureH = o.aspect ? Math.round(Math.min(max, Math.max(FIGURE_MIN_H, (o.w - 4) * o.aspect))) : LIST_FIGURE_MAX_H;
  const lines = Math.max(1, textLines(o.title, o.w, 7.4, 8));
  const strips = o.node?.type === "EVD" ? (readQuality(o.node) ? 2 : 1) : 0;
  return CARD_HEADER_H + FIGURE_GAP + figureH + TITLE_PAD + lines * LINE_H + contentHeight(o.content ?? "", o.w) + strips * STRIP_H + 4;
}
