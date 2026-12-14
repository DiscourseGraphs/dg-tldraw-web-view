import type { GraphNodeType } from "@dg/shared";
import type { GraphIndex } from "./graph";

/*
 * The node types you can make on the canvas: the imported graph's own types, plus a few the
 * graph may not have. Board labels from elsewhere map onto these when a card is converted.
 */

/** Canvas-local type IRIs, the way an imported graph's types have graph-local ones. */
const CANVAS_TYPE = "urn:dg-canvas:type:";

/** Added after the graph's own types, unless the graph already defines them. */
export const CANVAS_EXTRA_TYPES: GraphNodeType[] = [
  {
    id: "HYP",
    iri: `${CANVAS_TYPE}HYP`,
    label: "Hypothesis",
    baseType: null,
    prefix: "HYP",
    color: "#7e22ce",
    description: "A proposed explanation, to be tested.",
  },
  {
    id: "REQ",
    iri: `${CANVAS_TYPE}REQ`,
    label: "Request",
    // MIRA's Request node (schema/mira.yaml).
    baseType: "http://purl.org/mira-science/mira#Request",
    prefix: "REQ",
    color: "#0f766e",
    description: "A unit of work someone can pick up: an experiment, analysis or measurement still to do.",
  },
];

/**
 * Labels used on boards made elsewhere, mapped to a type above, with the status a converted card
 * starts with. ISS (Issue) is the older name for a Request. GAP (a measurement nobody has made yet)
 * is a Request still to be taken up: a candidate.
 */
export const TYPE_ALIASES: Record<string, { type: string; status?: string }> = {
  ISS: { type: "REQ" },
  GAP: { type: "REQ", status: "candidate" },
};

/**
 * Status a card labelled `code` starts with when it converts to type `typeId` ("" for none). Only
 * the label's own type gets it: a GAP card made into a Claim is not a candidate anything.
 */
export function statusForLabel(code: string, typeId: string): string {
  const alias = TYPE_ALIASES[code.toUpperCase()];
  return alias && alias.type === typeId ? (alias.status ?? "") : "";
}

/** Suggestions for a draft's status. Any text is allowed. */
export const STATUS_SUGGESTIONS = ["candidate", "open", "in progress", "done"];

/** The graph's types, then the canvas extras it lacks. */
export function canvasNodeTypes(index: GraphIndex | null): GraphNodeType[] {
  const own = index?.data.nodeTypes ?? [];
  const have = new Set(own.map((t) => t.id));
  return [...own, ...CANVAS_EXTRA_TYPES.filter((t) => !have.has(t.id))];
}

/** A type by id, prefix or alias (case-insensitive), from `types`. */
export function typeForCode(types: GraphNodeType[], code: string): GraphNodeType | undefined {
  const c = code.toUpperCase();
  const target = TYPE_ALIASES[c]?.type ?? c;
  return types.find((t) => t.id.toUpperCase() === target || t.prefix.toUpperCase() === target);
}

/** A checkbox at the start of a card ("☐ CLM - …"), which some boards use to mark review state. */
const CHECKBOX = /^\s*([☐☑☒])[^\S\n]*/u;

/** Split a leading checkbox off `text`: the box, and the text after it. */
export function readCheckbox(text: string): { mark: string | null; rest: string } {
  const m = text.match(CHECKBOX);
  return m ? { mark: m[1], rest: text.slice(m[0].length) } : { mark: null, rest: text };
}

/**
 * A card's discourse label: `meta.dgKind` when a script made the board, else a leading code with a
 * separator ("EVD - …", "GAP: …", or the code alone on its first line). A code without a separator
 * ("CLMs are…") is ordinary text. A checkbox before the code is skipped ("☐ CLM - …"). Returns the
 * code, the text after it, and the checkbox, if there was one.
 */
export function readLabel(
  text: string,
  meta: Record<string, unknown> | undefined,
  codes: string[],
): { code: string; rest: string; mark: string | null } | null {
  const { mark, rest: body } = readCheckbox(text);
  const kind = typeof meta?.dgKind === "string" ? meta.dgKind.toUpperCase() : null;
  const m = codes.length ? body.match(new RegExp(`^(${codes.join("|")})(?:\\s*[-–—:·]\\s*|[^\\S\\n]*\\n\\s*)`, "i")) : null;
  if (kind && codes.includes(kind)) return { code: kind, rest: m && m[1].toUpperCase() === kind ? body.slice(m[0].length) : body, mark };
  if (!m) return null;
  return { code: m[1].toUpperCase(), rest: body.slice(m[0].length), mark };
}

/** Every code `readLabel` should recognise: each type's id and prefix, and the aliases. */
export function labelCodes(types: GraphNodeType[]): string[] {
  const out = new Set<string>(Object.keys(TYPE_ALIASES));
  for (const t of types) {
    out.add(t.id.toUpperCase());
    if (t.prefix) out.add(t.prefix.toUpperCase());
  }
  return [...out].sort((a, b) => b.length - a.length);
}
