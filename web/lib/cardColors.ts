/*
 * Colors of a node card. A card is a solid block of its type's color, as nodes are in the Discourse
 * Graph plugins, so it can't be mistaken for a sub-canvas portal (a white window with a title bar),
 * even when the two share a hue. The rule follows the Roam plugin's `getPleasingColors`: a light
 * fill and a dark ink, both in the type's own hue, with the ink dark enough to read (WCAG AAA).
 */

export interface CardColors {
  /** The block itself. */
  fill: string;
  /** Text and controls on it. */
  ink: string;
  /** Hairlines between the card's parts. */
  line: string;
}

/**
 * How far the fill stands off a white canvas. Fixed as a contrast, not a lightness: at one lightness
 * a yellow or green block nearly vanishes when zoomed out while a red or violet one is still plain.
 */
const FILL_CONTRAST = 1.3;
/** Full saturation is harsh in a block this size. */
const FILL_SOFTEN = 0.68;
const INK_CONTRAST = 7;
const WHITE: Rgb = [255, 255, 255];
/** Used for a type whose color isn't hex. */
const NEUTRAL: Rgb = [55, 65, 81];

/** Panels laid on the card (source, quality, figure): lighter, but still in the card's hue. */
export const CARD_PANEL = "rgba(255,255,255,0.55)";

type Rgb = [number, number, number];

function parseHex(color: string): Rgb | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

/** Hue (0-360), saturation and lightness (0-100). */
function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const d = max - Math.min(R, G, B);
  const l = max - d / 2;
  if (!d) return [0, 0, l * 100];
  const h = max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, (d / (1 - Math.abs(2 * l - 1))) * 100, l * 100];
}

function fromHsl(h: number, s: number, l: number): Rgb {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
}

const toHex = (rgb: Rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function cardColors(typeColor: string): CardColors {
  const [h, s, l] = toHsl(parseHex(typeColor) ?? NEUTRAL);
  let fillL = 96;
  while (contrast(fromHsl(h, s * FILL_SOFTEN, fillL), WHITE) < FILL_CONTRAST) fillL -= 0.5;
  const fill = fromHsl(h, s * FILL_SOFTEN, fillL);
  // The type's own color if it already reads on the fill, else the first darker shade that does.
  let inkL = Math.min(l, 50);
  while (inkL > 0 && contrast(fromHsl(h, s, inkL), fill) < INK_CONTRAST) inkL -= 1;
  const ink = toHex(fromHsl(h, s, Math.max(0, inkL)));
  return { fill: toHex(fill), ink, line: `${ink}2e` };
}
