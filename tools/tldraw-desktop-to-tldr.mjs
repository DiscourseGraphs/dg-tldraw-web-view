#!/usr/bin/env node
// Convert a tldraw desktop board (.tldraw: a zip holding db.sqlite and assets/) into a .tldr file
// (tldraw's JSON format) that the web app's "Import board (.tldr)…" menu item reads.
//
//   npm run convert:tldraw -- path/to/board.tldraw [out.tldr]
//
// Keeps pages, shapes, bindings and assets; drops the desktop app's session, user and document
// records and its embedded scripts (the web app has the sub-canvas portal built in). Images and
// videos stored in the zip are inlined as data URLs; on import the web app uploads them to the
// room's asset store. Needs Node 22.13 or later (node:sqlite).

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { inflateRawSync } from "node:zlib";

const [input, outArg] = process.argv.slice(2);
if (!input || input === "-h" || input === "--help") {
  console.error("usage: npm run convert:tldraw -- <board.tldraw> [out.tldr]");
  process.exit(input ? 0 : 1);
}

let DatabaseSync;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  console.error("This needs node:sqlite (Node 22.13 or later). You have " + process.version + ".");
  process.exit(1);
}

/** Minimal zip reader: the central directory gives each entry's method and sizes. */
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip file (no end-of-central-directory record)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt zip central directory");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    entries.set(name, () => {
      if (method === 0) return raw;
      if (method === 8) return inflateRawSync(raw);
      throw new Error(`${name}: unsupported zip compression method ${method}`);
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const zip = readZip(readFileSync(input));
const db = zip.get("db.sqlite");
if (!db) throw new Error(`${input} has no db.sqlite: is it a tldraw desktop file?`);

const dir = mkdtempSync(join(tmpdir(), "tldraw-convert-"));
let schema, rows;
try {
  const dbPath = join(dir, "db.sqlite");
  writeFileSync(dbPath, db());
  const sql = new DatabaseSync(dbPath, { readOnly: true });
  schema = JSON.parse(sql.prepare("SELECT schema FROM metadata").get().schema);
  rows = sql.prepare("SELECT state FROM documents").all();
  sql.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const KEEP = new Set(["page", "shape", "binding", "asset"]);
const records = [];
let inlined = 0;
let bytes = 0;
const missing = [];
for (const { state } of rows) {
  const r = JSON.parse(typeof state === "string" ? state : Buffer.from(state).toString("utf8"));
  if (!KEEP.has(r.typeName)) continue;
  if (r.typeName === "asset" && typeof r.props?.src === "string" && r.props.src.startsWith("asset:")) {
    const file = zip.get(`assets/${r.props.src.slice("asset:".length)}`);
    if (!file) {
      missing.push(r.props.name || r.id);
      r.props.src = "";
    } else {
      const data = file();
      bytes += data.length;
      r.props.src = `data:${r.props.mimeType || "application/octet-stream"};base64,${data.toString("base64")}`;
      inlined++;
    }
  }
  records.push(r);
}

const out = outArg || input.replace(/\.tldraw$/i, "") + ".tldr";
writeFileSync(out, JSON.stringify({ tldrawFileFormatVersion: 1, schema, records }));
const count = (t) => records.filter((r) => r.typeName === t).length;
console.log(
  `${basename(out)}: ${count("page")} pages, ${count("shape")} shapes, ${count("binding")} bindings, ` +
    `${count("asset")} assets (${inlined} files inlined, ${(bytes / 1e6).toFixed(1)} MB)`,
);
if (missing.length) console.warn(`warning: ${missing.length} asset files missing from the zip: ${missing.join(", ")}`);
