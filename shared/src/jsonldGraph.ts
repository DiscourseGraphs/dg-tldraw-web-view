import type { GraphData, GraphNode, GraphNodeType, GraphRelation, GraphRelationType, GraphSource, GraphTask } from "./graph";

/*
 * JSON-LD → node store (GraphData). Runs in the browser (a room's "Import nodes") and in
 * tools/import-jsonld.mjs. Type imports only, so Node can load this file by stripping types.
 *
 * Two dialects:
 * - Discourse Graph JSON-LD (the Roam plugin and LIVES exports): NodeSchema and RelationDef records
 *   declare the types; RelationInstance records carry `predicate`, `source` and `destination`.
 * - MIRA JSON-LD (https://purl.org/mira-science/mira.jsonld): bare class names (Question, Claim,
 *   Evidence, Study, Protocol, Request, SourceDocument), relations as RelationInstance records typed
 *   with their predicate, and the same links inline as slots on the nodes.
 */

export interface JsonLdInput {
  /** File name, for the source list. */
  name: string;
  /** The parsed JSON-LD document. */
  doc: unknown;
}

export interface JsonLdResult {
  graph: GraphData;
  /** Relations dropped because an end is not a node in the input. */
  dropped: number;
}

const DGB = "https://discoursegraphs.com/schema/dg_base#";
const DG = "https://discoursegraphs.com/schema/dg_core#";
const MIRA = "http://purl.org/mira-science/mira#";
const PROV = "http://www.w3.org/ns/prov#";
const KNOWN_TYPES = {
  nodeSchema: `${DGB}NodeSchema`,
  relationDef: `${DGB}RelationDef`,
  relationInstance: `${DGB}RelationInstance`,
} as const;
const BASE_COLORS: Record<string, string> = {
  [`${DG}Question`]: "#856404",
  [`${DG}Claim`]: "#166534",
  [`${DG}Evidence`]: "#c0392b",
  [`${DG}Source`]: "#1e3a8a",
};
const FALLBACK_COLORS = ["#7f1d1d", "#b45309", "#0f766e", "#6d28d9", "#be185d", "#374151"];

/** MIRA classes, keyed by their local name, as node types with the ids the canvas uses elsewhere. */
const MIRA_TYPES: Record<string, { id: string; label: string; baseType: string | null; color: string; description: string }> = {
  Question: { id: "QUE", label: "Question", baseType: `${DG}Question`, color: "#856404", description: "A scientific unknown, addressable by research methods." },
  Claim: { id: "CLM", label: "Claim", baseType: `${DG}Claim`, color: "#166534", description: "An atomic, generalized assertion that answers a question." },
  Evidence: { id: "EVD", label: "Evidence", baseType: `${DG}Evidence`, color: "#c0392b", description: "A specific empirical observation from one application of a method." },
  SourceDocument: { id: "SRC", label: "Source", baseType: `${DG}Source`, color: "#1e3a8a", description: "A paper, preprint or book that reports evidence." },
  Study: { id: "STU", label: "Study", baseType: null, color: "#b45309", description: "An experiment or analysis that produces evidence." },
  Protocol: { id: "PRO", label: "Protocol", baseType: null, color: "#6d28d9", description: "The method a study follows." },
  Request: { id: "REQ", label: "Request", baseType: `${MIRA}Request`, color: "#0f766e", description: "A unit of work someone can pick up: an experiment, analysis or measurement still to do." },
  Entity: { id: "ENT", label: "Data", baseType: null, color: "#374151", description: "The data an observation rests on: a figure panel, image or dataset." },
};
/** Records that describe people and accounts, not nodes. */
const AGENT_TERMS = new Set(["UserAccount", "Agent", "Person", "SoftwareAgent", "Organization"]);

/** MIRA slots that link one node to another, with the label each way. */
const MIRA_SLOTS: Record<string, [string, string]> = {
  supports: ["Supports", "Supported by"],
  opposes: ["Opposes", "Opposed by"],
  addresses: ["Addresses", "Addressed by"],
  request_target: ["Request target", "Targeted by request"],
  request_for: ["Request for", "Requested by"],
  observationStatement: ["Observation of", "Observations"],
  observationBase: ["Based on", "Basis for"],
  observationOriginActivity: ["Produced by", "Produced"],
  is_grounded_in: ["Grounded in", "Grounds"],
  grounds: ["Grounds", "Grounded in"],
  follows: ["Follows", "Followed by"],
  sourceDocument: ["Reported in", "Reports"],
  describesActivity: ["Describes", "Described in"],
};

type Json = Record<string, unknown>;
type Expand = (value: unknown) => unknown;

function makeExpander(context: unknown): Expand {
  const prefixes: Record<string, string> = {};
  // A context may be a URL, an object, or a list of both; only the objects define prefixes here.
  const objects = (Array.isArray(context) ? context : [context]).filter(
    (c): c is Json => typeof c === "object" && c !== null,
  );
  const merged: Json = Object.assign({}, ...objects);
  for (const [k, v] of Object.entries(merged)) {
    const iri = typeof v === "string" ? v : (v as Json | null)?.["@id"];
    if (typeof iri === "string" && /[/#:]$/.test(iri)) prefixes[k] = iri;
  }
  // The Roam plugin writes dgb without a trailing '#'. Normalise to the ontology IRI.
  if (prefixes.dgb && !/[#/]$/.test(prefixes.dgb)) prefixes.dgb += "#";
  return (value) => {
    if (typeof value !== "string") return value;
    if (value in KNOWN_TYPES) return KNOWN_TYPES[value as keyof typeof KNOWN_TYPES];
    const m = /^([A-Za-z][\w-]*):(.*)$/.exec(value);
    if (m && prefixes[m[1]] !== undefined) return prefixes[m[1]] + m[2];
    if (m && !["http", "https", "urn", "mailto"].includes(m[1]) && merged[m[1]]) {
      const entry = merged[m[1]];
      const base = typeof entry === "string" ? entry : (entry as Json)["@id"];
      return String(base) + m[2];
    }
    return value;
  };
}

const asList = (v: unknown): unknown[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const asString = (v: unknown): string | null => (typeof v === "string" ? v : null);
const lastSegment = (iri: unknown): string => {
  const s = String(iri);
  const hash = s.lastIndexOf("#");
  const tail = hash >= 0 && hash < s.length - 1 ? s.slice(hash + 1) : s;
  return tail.replace(/\/+$/, "").split("/").pop() || s;
};

/** The local name of a MIRA or PROV term ("mira:Claim", the full IRI, or a bare "Claim"), else null. */
function miraTerm(t: unknown): string | null {
  if (typeof t !== "string") return null;
  for (const base of [MIRA, "mira:", PROV, "prov:"]) if (t.startsWith(base)) return t.slice(base.length);
  return /^[A-Za-z_][\w]*$/.test(t) ? t : null;
}
const isRelationInstance = (types: unknown[]) =>
  types.some((t) => t === KNOWN_TYPES.relationInstance || miraTerm(t) === "RelationInstance");

interface RawType { iri: string; label: string; baseType: string | null; prefix: string | null; color: string | null; description: string; id?: string }
interface RawRelType { iri: string; label: string; inverseOf: string | null; domain: string[]; range: string[]; coreType: string | null; id?: string }
interface RawNode { iri: string; typeIri: string; title: string; label: string; aliases: string[]; grounding: Json[]; content: string; created: string | null; modified: string | null; creator: string | null; status: string | null; tags: unknown[]; extras: Json }
interface RawRelation { iri: string | null; predicate: string; source: string; destination: string }

/** True for a node store that is already converted (a graph.json), as opposed to JSON-LD. */
export function isGraphData(x: unknown): x is GraphData {
  const g = x as Partial<GraphData> | null;
  return Boolean(g && typeof g === "object" && Array.isArray(g.nodes) && Array.isArray(g.nodeTypes) && Array.isArray(g.relations));
}

/** An empty node store with the four core Discourse Graph types, for a room with no list of its own. */
export function emptyGraph(): GraphData {
  const core = ["Question", "Claim", "Evidence", "SourceDocument"] as const;
  return {
    generatedAt: new Date(0).toISOString(),
    sources: [],
    nodeTypes: core.map((k) => {
      const t = MIRA_TYPES[k];
      return { id: t.id, iri: t.baseType ?? `${MIRA}${k}`, label: t.label, baseType: t.baseType, prefix: t.id, color: t.color, description: t.description };
    }),
    relationTypes: [],
    tasks: [],
    nodes: [],
    relations: [],
  };
}

export function jsonLdToGraph(inputs: JsonLdInput[], now: string = new Date().toISOString()): JsonLdResult {
  const nodeTypes = new Map<string, RawType>();
  const relationTypes = new Map<string, RawRelType>();
  const nodes = new Map<string, RawNode>();
  const relations: RawRelation[] = [];
  const sources: GraphSource[] = [];
  /** Inline slot links (MIRA), resolved once every node is known. */
  const slotLinks: RawRelation[] = [];

  for (const { name, doc: rawDoc } of inputs) {
    const doc = (rawDoc ?? {}) as Json;
    const expand = makeExpander(doc["@context"]);
    sources.push({
      iri: asString(doc["@id"]) ?? name,
      title: asString(doc["dct:title"]) ?? asString(doc.title) ?? null,
      generatedAt: asString(doc["prov:generatedAtTime"]) ?? null,
      file: name,
    });
    const items = asList(doc["@graph"]).filter((it): it is Json => typeof it === "object" && it !== null);

    // Pass 1: schema records
    for (const it of items) {
      const types = asList(it["@type"]).map(expand);
      const id = String(expand(it["@id"]));
      if (types.includes(KNOWN_TYPES.nodeSchema)) {
        nodeTypes.set(id, {
          iri: id,
          label: asString(it.label) ?? lastSegment(id),
          baseType: it.subClassOf ? String(expand(asList(it.subClassOf)[0])) : null,
          prefix: asString(it.prefix),
          color: asString(it.color),
          description: typeof it.content === "string" ? it.content : "",
        });
      } else if (types.includes(KNOWN_TYPES.relationDef)) {
        relationTypes.set(id, {
          iri: id,
          label: asString(it.label) ?? lastSegment(id),
          inverseOf: it.inverseOf ? String(expand(it.inverseOf)) : null,
          domain: asList(it.domain).map((d) => String(expand(d))),
          range: asList(it.range).map((d) => String(expand(d))),
          coreType: it.subPropertyOf ? String(expand(asList(it.subPropertyOf)[0])) : null,
        });
      }
    }
    // Pass 2: instances
    for (const it of items) {
      const types = asList(it["@type"]).map(expand);
      const id = String(expand(it["@id"]));
      if (types.includes(KNOWN_TYPES.nodeSchema) || types.includes(KNOWN_TYPES.relationDef)) continue;
      if (isRelationInstance(types)) {
        // DG names the predicate in `predicate`; MIRA types the record with it.
        const predicate = expand(it.predicate) ?? types.find((t) => !isRelationInstance([t]));
        if (typeof predicate !== "string") continue;
        relations.push({ iri: it["@id"] ? id : null, predicate, source: String(expand(it.source)), destination: String(expand(it.destination)) });
        continue;
      }
      if (types.some((t) => AGENT_TERMS.has(miraTerm(t) ?? ""))) continue;
      let typeIri = (types.find((t) => typeof t === "string" && nodeTypes.has(t)) ?? types[0]) as string | undefined;
      if (!typeIri) continue;
      const mira = nodeTypes.has(typeIri) ? null : miraTerm(typeIri);
      if (mira && MIRA_TYPES[mira]) {
        typeIri = mira === "Entity" ? `${PROV}Entity` : `${MIRA}${mira}`;
        if (!nodeTypes.has(typeIri)) {
          const t = MIRA_TYPES[mira];
          nodeTypes.set(typeIri, { iri: typeIri, label: t.label, baseType: t.baseType, prefix: t.id, color: t.color, description: t.description, id: t.id });
        }
      }
      if (!nodeTypes.has(typeIri)) {
        nodeTypes.set(typeIri, { iri: typeIri, label: lastSegment(typeIri), baseType: null, prefix: null, color: null, description: "" });
      }
      const known = new Set(["@id", "@type", "title", "label", "aliases", "grounding", "content", "created", "modified", "creator", "tags", "extras", "status"]);
      const extras: Json = { ...(typeof it.extras === "object" && it.extras ? (it.extras as Json) : {}) };
      for (const [k, v] of Object.entries(it)) if (!known.has(k)) extras[k] = v;
      if (mira) {
        for (const slot of Object.keys(MIRA_SLOTS)) {
          for (const target of asList(it[slot])) {
            const ref = typeof target === "object" && target ? (target as Json)["@id"] : target;
            if (typeof ref === "string") slotLinks.push({ iri: null, predicate: `${MIRA}${slot}`, source: id, destination: String(expand(ref)) });
          }
        }
      }
      const prefix = nodeTypes.get(typeIri)?.prefix;
      const rawTitle = asString(it.title) ?? asString(it.label) ?? (mira ? id.replace(/^https?:\/\//, "") : lastSegment(id));
      // MIRA titles repeat the type code ("CLM - …"); the card shows the type already.
      const title = mira && prefix ? rawTitle.replace(new RegExp(`^\\s*${prefix}\\s*[-–—:]\\s*`), "") : rawTitle;
      const aliases = asList(it.aliases).filter((a): a is string => typeof a === "string" && Boolean(a.trim()));
      nodes.set(id, {
        iri: id,
        typeIri,
        title,
        // Display text on cards and in lists: an explicit label, else the first alias, else the title.
        label: asString(it.label) ?? aliases[0] ?? title,
        aliases,
        grounding: asList(it.grounding).filter((g): g is Json => Boolean(g) && typeof (g as Json).url === "string"),
        content: typeof it.content === "string" ? it.content : "",
        created: asString(it.created),
        modified: asString(it.modified),
        creator: asString(it.creator),
        status: asString(it.status) ?? (mira ? asString(it["dgkit:status"]) : null),
        tags: asList(it.tags),
        extras,
      });
    }
  }

  // MIRA slots become relations, with a relation type (and its inverse) for each slot used.
  for (const link of slotLinks) {
    if (!nodes.has(link.destination)) continue;
    relations.push(link);
  }
  for (const r of relations) {
    const slot = miraTerm(r.predicate);
    if (relationTypes.has(r.predicate) || !slot || !MIRA_SLOTS[slot]) continue;
    r.predicate = `${MIRA}${slot}`;
    if (relationTypes.has(r.predicate)) continue;
    const [label, inverse] = MIRA_SLOTS[slot];
    relationTypes.set(r.predicate, { iri: r.predicate, label, inverseOf: null, domain: [], range: [], coreType: null, id: slot });
    relationTypes.set(`${r.predicate}-inverse`, { iri: `${r.predicate}-inverse`, label: inverse, inverseOf: r.predicate, domain: [], range: [], coreType: null, id: `${slot}-inverse` });
  }

  // Short ids: last segment when unique, else full IRI. A type with a fixed id keeps it.
  function shortIds(map: Map<string, { id?: string }>): Map<string, string> {
    const counts = new Map<string, number>();
    for (const iri of map.keys()) { const s = lastSegment(iri); counts.set(s, (counts.get(s) ?? 0) + 1); }
    const ids = new Map<string, string>();
    for (const [iri, v] of map) { const s = lastSegment(iri); ids.set(iri, v.id ?? (counts.get(s) === 1 ? s : iri)); }
    return ids;
  }
  const nodeIds = shortIds(nodes as Map<string, { id?: string }>);
  const typeIds = shortIds(nodeTypes);
  const relTypeIds = shortIds(relationTypes);

  // MIRA classes in reading order (Question, Claim, Evidence, …); other types keep file order.
  const miraRank = Object.values(MIRA_TYPES).map((t) => t.id);
  const rank = (t: RawType) => (t.id ? miraRank.indexOf(t.id) : miraRank.length);
  let fallbackIdx = 0;
  const outTypes: GraphNodeType[] = [...nodeTypes.values()].sort((a, b) => rank(a) - rank(b)).map((t) => ({
    id: typeIds.get(t.iri)!,
    iri: t.iri,
    label: t.label,
    baseType: t.baseType,
    prefix: t.prefix ?? t.label.split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 4),
    color: t.color ?? (t.baseType && BASE_COLORS[t.baseType]) ?? FALLBACK_COLORS[fallbackIdx++ % FALLBACK_COLORS.length],
    description: t.description,
  }));
  const outRelTypes: GraphRelationType[] = [...relationTypes.values()].map((r) => ({
    id: relTypeIds.get(r.iri)!,
    iri: r.iri,
    label: r.label,
    inverseOf: r.inverseOf ? (relTypeIds.get(r.inverseOf) ?? r.inverseOf) : null,
    domain: r.domain.map((d) => typeIds.get(d) ?? d),
    range: r.range.map((d) => typeIds.get(d) ?? d),
    coreType: r.coreType,
  }));
  const outNodes: GraphNode[] = [...nodes.values()].map((n) => ({
    id: nodeIds.get(n.iri)!,
    iri: n.iri,
    url: /^https?:\/\//.test(n.iri) ? n.iri : null,
    type: typeIds.get(n.typeIri)!,
    title: n.title,
    label: n.label,
    aliases: n.aliases,
    tasks: n.tags.filter((t): t is string => typeof t === "string" && t.startsWith("task/")).map((t) => t.slice(5)),
    grounding: n.grounding.map((g) => ({
      kind: (asString(g.kind) ?? "other") as GraphNode["grounding"][number]["kind"],
      label: asString(g.label) ?? asString(g.kind) ?? "image",
      caption: asString(g.caption),
      url: String(g.url),
    })),
    content: n.content,
    created: n.created,
    modified: n.modified,
    creator: n.creator,
    status: n.status,
    tags: n.tags as string[],
    extras: n.extras,
  }));
  const seenRel = new Set<string>();
  const outRelations: GraphRelation[] = [];
  let dropped = 0;
  for (const r of relations) {
    const type = relTypeIds.get(r.predicate) ?? r.predicate;
    const source = nodeIds.get(r.source), destination = nodeIds.get(r.destination);
    if (!source || !destination) { dropped++; continue; }
    const id = r.iri ? (lastSegment(r.iri) === r.iri ? r.iri : `${type}/${source}/${destination}`) : `${type}/${source}/${destination}`;
    if (seenRel.has(id)) continue;
    seenRel.add(id);
    outRelations.push({ id, type, source, destination });
  }

  // Tasks: the task/* tags. The name comes from a node's `taskType` extra when it has exactly one task.
  const taskInfo = new Map<string, { id: string; label: string | null; count: number }>();
  for (const n of outNodes) {
    for (const t of n.tasks) {
      const info = taskInfo.get(t) ?? { id: t, label: null, count: 0 };
      info.count++;
      if (!info.label && n.tasks.length === 1 && typeof n.extras.taskType === "string") info.label = n.extras.taskType;
      taskInfo.set(t, info);
    }
  }
  const outTasks: GraphTask[] = [...taskInfo.values()]
    .map((t) => ({ ...t, label: t.label ?? t.id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    graph: { generatedAt: now, sources, nodeTypes: outTypes, relationTypes: outRelTypes, tasks: outTasks, nodes: outNodes, relations: outRelations },
    dropped,
  };
}
