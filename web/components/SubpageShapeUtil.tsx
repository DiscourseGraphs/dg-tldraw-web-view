"use client";

import { useEffect, useState } from "react";
import {
  BaseBoxShapeUtil,
  HTMLContainer,
  atom,
  resizeBox,
  useEditor,
  useValue,
  type Editor,
  type TLAssetId,
  type TLPageId,
  type TLResizeInfo,
} from "tldraw";
import {
  DEFAULT_SUBPAGE_ACCENT,
  DEFAULT_SUBPAGE_SIZE,
  DISCOURSE_NODE_SHAPE,
  SUBPAGE_SHAPE,
  subpageShapeMigrations,
  subpageShapeProps,
  type DiscourseNodeShape,
  type GraphNodeType,
  type SubpageShape,
} from "@dg/shared";
import { enterPage } from "@/lib/subpages";
import { TYPE_ALIASES } from "@/lib/nodeTypes";

/**
 * A portal into another page of the room. Its body is a scaled map of that page: every shape in its
 * real position, discourse types in their colors, titles where they fit, images in place. The map
 * is read live from the store and stores nothing. Click the title bar (or double-click the body)
 * to go in. Behaviour matches the nested-pages prototype for tldraw desktop.
 */
export class SubpageShapeUtil extends BaseBoxShapeUtil<SubpageShape> {
  static override type = SUBPAGE_SHAPE;
  static override props = subpageShapeProps;
  static override migrations = subpageShapeMigrations;

  getDefaultProps(): SubpageShape["props"] {
    return { ...DEFAULT_SUBPAGE_SIZE, title: "", subtitle: "", targetPageId: "", accent: DEFAULT_SUBPAGE_ACCENT };
  }

  override canEdit() {
    return false;
  }
  // Bindable (the BaseBoxShapeUtil default): arrows to and from a portal are how relations show at the coarser scale.
  override onResize(shape: SubpageShape, info: TLResizeInfo<SubpageShape>) {
    return resizeBox(shape, info);
  }
  override onDoubleClick(shape: SubpageShape) {
    enterPage(this.editor, shape.props.targetPageId as TLPageId);
    // Returning a (no-op) change ends the double-click here. Returning nothing lets tldraw treat it
    // as a double-click on empty canvas, which drops a text box on the page just opened.
    return { id: shape.id, type: shape.type };
  }
  override getText(shape: SubpageShape) {
    return portalTitle(this.editor, shape);
  }

  component(shape: SubpageShape) {
    return <SubpagePortal shape={shape} />;
  }

  getIndicatorPath(shape: SubpageShape) {
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, RADIUS);
    return path;
  }

  override toSvg(shape: SubpageShape) {
    return <SubpageSvg editor={this.editor} shape={shape} />;
  }
}

// ---------------------------------------------------------------------------------------------
// Grammar: which label prefixes count as discourse types, and their colors. The live graph's node
// types win; the built-in list (the Discourse Graph plugin's defaults) covers boards made elsewhere.

const BUILT_IN_TYPES: Record<string, string> = {
  QUE: "#99890e",
  HYP: "#B25FDB",
  CLM: "#7DA13E",
  EVD: "#DB134A",
  RES: "#E8590C",
  SRC: "#3B82F6",
  REQ: "#0f766e",
  ISS: "#868E96",
};

const liveTypes = atom<GraphNodeType[]>("dg-subpage-grammar", []);
/** Called once the graph store loads, so previews color prefixed labels with this canvas's own types. */
export function setSubpageGrammar(types: GraphNodeType[] | undefined) {
  liveTypes.set(types ?? []);
}

function grammar(): Map<string, string> {
  const out = new Map(Object.entries(BUILT_IN_TYPES));
  for (const t of liveTypes.get()) {
    out.set(t.id.toUpperCase(), t.color);
    if (t.prefix) out.set(t.prefix.toUpperCase(), t.color);
  }
  // Older labels (ISS, GAP) take the color of the type they convert to.
  for (const [alias, target] of Object.entries(TYPE_ALIASES)) {
    const color = out.get(target.type);
    if (color) out.set(alias, color);
  }
  return out;
}

// tldraw's named colors, as light fills and mid strokes for the map.
const FILL: Record<string, string> = {
  black: "#e8e8ea", grey: "#e6e8eb", "light-violet": "#ede9fb", violet: "#e6ddf7", blue: "#dbe8fb",
  "light-blue": "#dcecfa", yellow: "#faf1cf", orange: "#fbe6d2", green: "#dcefdc", "light-green": "#e2f2df",
  "light-red": "#fbe0e0", red: "#fadddd", white: "#f4f5f7",
};
const STROKE: Record<string, string> = {
  black: "#b6bac0", grey: "#c2c6cc", "light-violet": "#c3b6ec", violet: "#a98fe0", blue: "#8fb6ef",
  "light-blue": "#9cc6f2", yellow: "#e2c65a", orange: "#eab183", green: "#8fce8f", "light-green": "#a7d9a2",
  "light-red": "#eda3a3", red: "#e88f8f", white: "#d7dae0",
};

const HEADER = 40;
const RADIUS = 10;
const PAD = 8;
/** Smallest scaled box that still shows its title; below this, a typed box shows only its code. */
const TITLE_MIN = { w: 44, h: 13 };
/** Stacking in the map: frames at the back, images on top. */
const Z = { frame: 0, geo: 1, portal: 1, node: 2, text: 2, image: 3 } as const;

type Kind = keyof typeof Z;
interface MapBox {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: Kind;
  title: string;
  /** Discourse type color (node), accent (portal) or tldraw color name (geo). */
  color: string;
  code?: string;
  /** Image asset to show in the box. */
  assetId?: TLAssetId;
  video?: boolean;
}
interface PageMap {
  boxes: MapBox[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

function plain(editor: Editor, shape: { id: string; type: string; props: unknown }): string {
  const props = shape.props as { text?: unknown };
  if (typeof props.text === "string") return props.text;
  const s = editor.getShape(shape.id as never);
  return (s ? editor.getShapeUtil(s).getText(s) : "") ?? "";
}

function portalTitle(editor: Editor, shape: SubpageShape): string {
  return shape.props.title || editor.getPage(shape.props.targetPageId as TLPageId)?.name || "Sub-canvas";
}

/** One box per shape of the target page, in page coordinates. Null when the page is gone. */
function readMap(editor: Editor, targetPageId: string): PageMap | null {
  if (!targetPageId || !editor.getPage(targetPageId as TLPageId)) return null;
  const types = grammar();
  const codes = [...types.keys()].map((c) => c.replace(/[^A-Z0-9]/g, "")).filter(Boolean);
  // A prefix only types a card when a separator follows it ("EVD - …", "QUE\n…"), so "LDL receptor" stays plain.
  const prefix = codes.length ? new RegExp(`^\\s*(${codes.join("|")})(?:\\s*[-–—:·]\\s*|\\n)`, "i") : null;
  const boxes: MapBox[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id of editor.getPageShapeIds(targetPageId as TLPageId)) {
    const s = editor.getShape(id);
    // Arrows would stretch the bounds between their ends; groups would cover their own children;
    // freehand strokes are annotations, not content. None of them are drawn.
    if (!s || s.type === "arrow" || s.type === "group" || s.type === "draw" || s.type === "highlight" || s.type === "line") continue;
    const pb = editor.getShapePageBounds(id);
    if (!pb || !pb.w || !pb.h) continue;
    minX = Math.min(minX, pb.x);
    minY = Math.min(minY, pb.y);
    maxX = Math.max(maxX, pb.maxX);
    maxY = Math.max(maxY, pb.maxY);
    const base = { x: pb.x, y: pb.y, w: pb.w, h: pb.h };
    if (s.type === DISCOURSE_NODE_SHAPE) {
      const p = (s as DiscourseNodeShape).props;
      boxes.push({ ...base, kind: "node", title: p.title, color: p.color, code: p.nodeType });
    } else if (s.type === SUBPAGE_SHAPE) {
      const p = (s as SubpageShape).props;
      boxes.push({ ...base, kind: "portal", title: portalTitle(editor, s as SubpageShape), color: p.accent });
    } else if (s.type === "frame") {
      boxes.push({ ...base, kind: "frame", title: (s.props as { name?: string }).name || "Frame", color: "grey" });
    } else if (s.type === "image" || s.type === "video") {
      const assetId = (s.props as { assetId?: TLAssetId | null }).assetId ?? undefined;
      boxes.push({ ...base, kind: "image", title: "", color: "grey", assetId, video: s.type === "video" });
    } else if (s.type === "text") {
      boxes.push({ ...base, kind: "text", title: plain(editor, s).replace(/\s+/g, " ").trim(), color: "black" });
    } else {
      const text = plain(editor, s);
      const m = prefix ? text.match(prefix) : null;
      const color = (s.props as { color?: string }).color ?? "grey";
      if (m) {
        const code = m[1].toUpperCase();
        boxes.push({ ...base, kind: "node", code, color: types.get(code) ?? "#868e96", title: text.slice(m[0].length).replace(/\s+/g, " ").trim() });
      } else {
        boxes.push({ ...base, kind: "geo", color, title: text.replace(/\s+/g, " ").trim() });
      }
    }
  }
  boxes.sort((a, b) => Z[a.kind] - Z[b.kind]);
  return { boxes, bounds: boxes.length ? { minX, minY, maxX, maxY } : null };
}

/** Scale-to-fit of the page into the portal body, centred. */
function layout(shape: SubpageShape, bounds: NonNullable<PageMap["bounds"]>) {
  const subH = shape.props.subtitle ? 18 : 0;
  const area = { x: PAD, y: HEADER + subH + PAD, w: shape.props.w - PAD * 2, h: shape.props.h - HEADER - subH - PAD * 2 };
  const pw = Math.max(1, bounds.maxX - bounds.minX);
  const ph = Math.max(1, bounds.maxY - bounds.minY);
  const scale = Math.max(0, Math.min(area.w / pw, area.h / ph));
  return { area, scale, offX: area.x + (area.w - pw * scale) / 2, offY: area.y + (area.h - ph * scale) / 2 };
}

function tint(hex: string, a: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return `rgba(150,150,150,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Fill and border for a box, shared by the live render and the export so they can't drift. */
function boxStyle(b: MapBox): { fill: string; stroke: string; dashed?: boolean; strokeWidth: number } {
  switch (b.kind) {
    case "frame":
      return { fill: "none", stroke: "#b6bcc2", dashed: true, strokeWidth: 1 };
    case "image":
      return { fill: b.video ? "#2b2f36" : "#eef2f7", stroke: "#cfd8e6", strokeWidth: 1 };
    case "node":
      return { fill: tint(b.color, 0.16), stroke: b.color, strokeWidth: 1 };
    case "portal":
      return { fill: tint(b.color, 0.1), stroke: b.color, strokeWidth: 1.5 };
    case "text":
      return { fill: "none", stroke: "none", strokeWidth: 0 };
    default:
      return { fill: FILL[b.color] ?? "#f1f3f5", stroke: STROKE[b.color] ?? "#cfd3d9", strokeWidth: 1 };
  }
}

function label(b: MapBox) {
  return (b.code ? `${b.code}  ` : "") + b.title;
}

// ---------------------------------------------------------------------------------------------

function SubpagePortal({ shape }: { shape: SubpageShape }) {
  const editor = useEditor();
  const { w, h, subtitle, targetPageId, accent } = shape.props;
  const map = useValue("dg-subpage-map", () => readMap(editor, targetPageId), [editor, targetPageId]);
  const title = useValue("dg-subpage-title", () => portalTitle(editor, shape), [editor, shape]);
  const L = map?.bounds ? layout(shape, map.bounds) : null;

  return (
    <HTMLContainer
      id={shape.id}
      style={{
        width: w,
        height: h,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        borderRadius: RADIUS,
        background: "#fff",
        border: `1.5px solid ${accent}`,
        boxShadow: "0 2px 10px rgba(20,20,40,0.10)",
        pointerEvents: "none",
        fontFamily: "var(--tl-font-sans, Inter, system-ui, sans-serif)",
      }}
    >
      <div
        title="Open sub-canvas"
        onPointerDown={(e) => {
          // A DOM handler, so the first click opens the page whatever is selected.
          if (e.button !== 0) return;
          e.stopPropagation();
          enterPage(editor, targetPageId as TLPageId);
        }}
        style={{
          flex: "0 0 auto",
          height: HEADER,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 10px",
          background: accent,
          color: "#fff",
          cursor: map ? "pointer" : "default",
          pointerEvents: "all",
          userSelect: "none",
        }}
      >
        <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1 }}>{title}</span>
        <span style={{ fontSize: 11, opacity: 0.85, whiteSpace: "nowrap" }}>{map?.boxes.length ?? 0} items</span>
        <span style={{ fontSize: 15, fontWeight: 700 }}>↗</span>
      </div>
      {subtitle ? (
        <div style={{ flex: "0 0 auto", padding: "4px 10px 0", fontSize: 11, color: "#70757a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {subtitle}
        </div>
      ) : null}
      <div style={{ position: "relative", flex: 1, overflow: "hidden", margin: `0 ${PAD}px ${PAD}px`, background: "#fcfcfd", borderRadius: 6 }}>
        {!map ? (
          <Placeholder text={targetPageId ? "target page not found" : "not linked to a page"} />
        ) : !L ? (
          <Placeholder text="empty page" />
        ) : (
          map.boxes.map((b, i) => {
            const bw = Math.max(2, b.w * L.scale);
            const bh = Math.max(2, b.h * L.scale);
            const left = L.offX + (b.x - map.bounds!.minX) * L.scale - L.area.x;
            const top = L.offY + (b.y - map.bounds!.minY) * L.scale - L.area.y;
            const st = boxStyle(b);
            const hasImg = b.kind === "image" && b.assetId && !b.video;
            return (
              <div
                key={i}
                style={{
                  position: "absolute",
                  left,
                  top,
                  width: bw,
                  height: bh,
                  borderRadius: Math.min(4, bh / 4),
                  boxSizing: "border-box",
                  overflow: b.kind === "text" ? "visible" : "hidden",
                  background: st.fill === "none" ? "transparent" : st.fill,
                  border: st.strokeWidth ? `${st.strokeWidth}px ${st.dashed ? "dashed" : "solid"} ${st.stroke}` : "none",
                }}
              >
                {hasImg ? <PreviewImage assetId={b.assetId!} width={bw} /> : null}
                {b.video && bw > 16 && bh > 16 ? (
                  <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: Math.min(18, bh / 3) }}>▶</div>
                ) : null}
                <BoxLabel b={b} bw={bw} bh={bh} />
              </div>
            );
          })
        )}
      </div>
    </HTMLContainer>
  );
}

function Placeholder({ text }: { text: string }) {
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#9aa0a6", fontSize: 13 }}>
      {text}
    </div>
  );
}

function BoxLabel({ b, bw, bh }: { b: MapBox; bw: number; bh: number }) {
  if (b.kind === "text") {
    if (bw <= 20 || !b.title) return null;
    const fs = Math.max(7, Math.min(13, bh * 0.9));
    return (
      <div style={{ position: "absolute", left: 0, top: 0, width: bw, fontSize: fs, lineHeight: 1.05, color: "#495057", fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {b.title}
      </div>
    );
  }
  if (b.title && bw > TITLE_MIN.w && bh > TITLE_MIN.h) {
    const fs = Math.max(6.5, Math.min(11, bh * 0.32));
    return (
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          padding: "1px 3px",
          fontSize: fs,
          lineHeight: 1.15,
          fontWeight: b.kind === "node" || b.kind === "portal" ? 600 : 400,
          color: b.kind === "frame" ? "#6b7178" : "#2b2f33",
          display: "-webkit-box",
          WebkitLineClamp: Math.max(1, Math.floor(bh / (fs * 1.3))),
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }}
      >
        {label(b)}
      </div>
    );
  }
  if (b.code && bw > 20 && bh > 10) {
    return <div style={{ position: "absolute", top: 1, left: 2, fontSize: Math.max(6, Math.min(9, bh * 0.5)), fontWeight: 700, color: b.color }}>{b.code}</div>;
  }
  return null;
}

/** Resolves through the room's asset store, so it works for uploaded (synced) and local images alike. */
function PreviewImage({ assetId, width }: { assetId: TLAssetId; width: number }) {
  const editor = useEditor();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    editor
      .resolveAssetUrl(assetId, { screenScale: Math.min(1, width / 400) })
      .then((url) => live && setSrc(url))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [editor, assetId, width]);
  if (!src) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" draggable={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />;
}

// ---------------------------------------------------------------------------------------------

/** Export (PNG/SVG): the same map, drawn in SVG, so a portal is not a blank box in exports. */
function SubpageSvg({ editor, shape }: { editor: Editor; shape: SubpageShape }) {
  const { w, h, subtitle, accent, targetPageId } = shape.props;
  const map = readMap(editor, targetPageId);
  const L = map?.bounds ? layout(shape, map.bounds) : null;
  const clip = `dgsp-${shape.id.replace(/[^a-zA-Z0-9]/g, "")}`;
  const font = "Inter, system-ui, sans-serif";
  const fit = (s: string, px: number, size: number) => {
    const max = Math.max(1, Math.floor(px / (size * 0.55)));
    return s.length > max ? s.slice(0, Math.max(1, max - 1)) + "…" : s;
  };
  return (
    <g>
      <defs>
        <clipPath id={`${clip}-h`}>
          <rect x={0} y={0} width={w} height={HEADER} />
        </clipPath>
        <clipPath id={`${clip}-b`}>
          <rect x={PAD} y={HEADER + (subtitle ? 18 : 0)} width={w - PAD * 2} height={h - HEADER - (subtitle ? 18 : 0) - PAD} rx={6} />
        </clipPath>
      </defs>
      <rect x={0} y={0} width={w} height={h} rx={RADIUS} fill="#fff" stroke={accent} strokeWidth={1.5} />
      <rect x={0} y={0} width={w} height={HEADER + RADIUS} rx={RADIUS} fill={accent} clipPath={`url(#${clip}-h)`} />
      <text x={10} y={25} fontFamily={font} fontSize={14} fontWeight={600} fill="#fff">
        {fit(portalTitle(editor, shape), w - 110, 14)}
      </text>
      <text x={w - 18} y={25} fontFamily={font} fontSize={15} fontWeight={700} fill="#fff">
        ↗
      </text>
      {subtitle ? (
        <text x={10} y={HEADER + 14} fontFamily={font} fontSize={11} fill="#70757a">
          {fit(subtitle, w - 20, 11)}
        </text>
      ) : null}
      <g clipPath={`url(#${clip}-b)`}>
        {map && L
          ? map.boxes.map((b, i) => {
              const bw = Math.max(2, b.w * L.scale);
              const bh = Math.max(2, b.h * L.scale);
              const x = L.offX + (b.x - map.bounds!.minX) * L.scale;
              const y = L.offY + (b.y - map.bounds!.minY) * L.scale;
              const st = boxStyle(b);
              const fs = b.kind === "text" ? Math.max(7, Math.min(13, bh * 0.9)) : Math.max(6.5, Math.min(11, bh * 0.32));
              const showTitle = b.kind === "text" ? bw > 20 && !!b.title : !!b.title && bw > TITLE_MIN.w && bh > TITLE_MIN.h;
              const src = b.kind === "image" && b.assetId && !b.video ? editor.getAsset(b.assetId)?.props : undefined;
              const href = src && "src" in src && typeof src.src === "string" && !src.src.startsWith("asset:") ? src.src : null;
              return (
                <g key={i}>
                  <rect
                    x={x}
                    y={y}
                    width={bw}
                    height={bh}
                    rx={Math.min(4, bh / 4)}
                    fill={st.fill}
                    stroke={st.stroke}
                    strokeWidth={st.strokeWidth}
                    strokeDasharray={st.dashed ? "3 2" : undefined}
                  />
                  {href ? <image href={href} x={x} y={y} width={bw} height={bh} preserveAspectRatio="xMidYMid slice" /> : null}
                  {showTitle ? (
                    <text x={x + 3} y={y + fs + 1} fontFamily={font} fontSize={fs} fontWeight={b.kind === "node" || b.kind === "portal" ? 600 : 400} fill="#2b2f33">
                      {fit(b.kind === "text" ? b.title : label(b), bw - 6, fs)}
                    </text>
                  ) : null}
                </g>
              );
            })
          : null}
      </g>
      {!map || !L ? (
        <text x={w / 2} y={(h + HEADER) / 2} textAnchor="middle" fontFamily={font} fontSize={13} fill="#9aa0a6">
          {!map ? "target page not found" : "empty page"}
        </text>
      ) : null}
    </g>
  );
}
