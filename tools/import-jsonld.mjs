#!/usr/bin/env node
// Import one or more Discourse Graph or MIRA JSON-LD files into a node store (graph.json): by
// default the app's built-in one, web/public/graph.json. A room can also import its own list in the
// browser (Explore → Import nodes); both use shared/src/jsonldGraph.ts. See schema/README.md.
//
//   node tools/import-jsonld.mjs <file.jsonld> [more.jsonld ...] [--out web/public/graph.json]
//
// Needs Node 22.18 or later, which loads the shared TypeScript module directly.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { jsonLdToGraph } from "../shared/src/jsonldGraph.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const inputs = [];
let out = path.join(here, "..", "web", "public", "graph.json");
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out") out = args[++i];
  else inputs.push(args[i]);
}
if (!inputs.length) {
  console.error("usage: import-jsonld.mjs <file.jsonld> [...] [--out FILE]");
  process.exit(1);
}

const { graph, dropped } = jsonLdToGraph(
  inputs.map((file) => ({ name: path.basename(file), doc: JSON.parse(fs.readFileSync(file, "utf8")) })),
);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(graph));
console.log(
  `wrote ${out}: ${graph.nodeTypes.length} node types, ${graph.relationTypes.length} relation types, ${graph.nodes.length} nodes, ${graph.relations.length} relations, ${graph.tasks.length} tasks${dropped ? ` (${dropped} relations dropped: unknown endpoint)` : ""}`,
);
