import { parseTldrawJsonFile, serializeTldrawJsonBlob, type Editor, type TLAsset, type TLPage, type TLRecord } from "tldraw";
import { lineage, parentPageIdOf } from "./subpages";

/**
 * Whole-board import and export as a `.tldr` file (tldraw's JSON format). Import is what makes a
 * multi-page board, made anywhere, open in a browser with no setup: one person imports it into a
 * room, everyone with the link sees it. Images embedded in the file are uploaded through the room's
 * asset store (the sync worker's R2 bucket, or the browser in local mode) rather than stored inline.
 */

const KEEP = new Set(["page", "shape", "binding", "asset"]);

export interface ImportSummary {
  pages: number;
  shapes: number;
  assets: number;
}

/** Throws with a message fit to show the user. */
export async function importBoard(editor: Editor, file: File, onProgress?: (msg: string) => void): Promise<ImportSummary> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) {
    throw new Error(
      "That is a tldraw desktop file (.tldraw, a zip). Convert it first: npm run convert:tldraw -- path/to/board.tldraw, then import the .tldr it writes.",
    );
  }
  const parsed = parseTldrawJsonFile({ json: await file.text(), schema: editor.store.schema });
  if (!parsed.ok) {
    const e = parsed.error as { type: string; cause?: unknown };
    throw new Error(`Could not read ${file.name} as a tldraw board (${e.type}${e.cause ? `: ${String(e.cause)}` : ""}).`);
  }
  const records = parsed.value.allRecords().filter((r) => KEEP.has(r.typeName));
  const pages = records.filter((r): r is TLPage => r.typeName === "page");
  if (!pages.length) throw new Error(`${file.name} has no pages.`);

  const occupied = editor.getPages().some((p) => editor.getPageShapeIds(p.id).size > 0);
  if (occupied) {
    throw new Error("This canvas already has shapes on it. Open a new, empty canvas (a new /c/… link) and import there.");
  }

  // Inline images become uploads, one at a time so a large board doesn't open dozens of requests.
  const out: TLRecord[] = [];
  let uploaded = 0;
  const assets = records.filter((r): r is TLAsset => r.typeName === "asset");
  for (const r of records) {
    if (r.typeName !== "asset") {
      out.push(r);
      continue;
    }
    const asset = r as TLAsset;
    const src = (asset.props as { src?: unknown }).src;
    if (typeof src === "string" && src.startsWith("data:")) {
      onProgress?.(`Uploading image ${uploaded + 1} of ${assets.filter((a) => String((a.props as { src?: unknown }).src).startsWith("data:")).length}…`);
      const blob = await (await fetch(src)).blob();
      const props = asset.props as { name?: string; mimeType?: string | null };
      const upload = new File([blob], props.name || "asset", { type: props.mimeType || blob.type });
      const result = await editor.uploadAsset(asset, upload);
      out.push({ ...asset, props: { ...asset.props, src: result.src }, meta: { ...asset.meta, ...(result.meta ?? {}) } } as TLAsset);
      uploaded++;
    } else {
      out.push(asset);
    }
  }

  // The first root page (no parent) in page order is where the board opens.
  const sorted = [...pages].sort((a, b) => (a.index < b.index ? -1 : a.index > b.index ? 1 : 0));
  const start = sorted.find((p) => !parentPageIdOf(p) || !pages.some((q) => q.id === parentPageIdOf(p))) ?? sorted[0];

  editor.run(
    () => {
      const before = editor.getPages();
      editor.store.put(out);
      editor.setCurrentPage(start.id);
      for (const p of before) if (!pages.some((n) => n.id === p.id)) editor.deletePage(p.id);
    },
    { history: "ignore" },
  );
  editor.zoomToFit({ animation: { duration: 200 } });
  return { pages: pages.length, shapes: out.filter((r) => r.typeName === "shape").length, assets: uploaded };
}

/** Download the whole room (every page, images inlined) as a `.tldr` file. */
export async function exportBoard(editor: Editor) {
  const root = lineage(editor)[0];
  const name = (editor.getDocumentSettings().name || root?.name || "board").replace(/[^\w.-]+/g, "-").slice(0, 60);
  const blob = await serializeTldrawJsonBlob(editor);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.tldr`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
