# dg-tldraw-web-view

> **Experimental research prototype.** This is the Discourse Graphs team's fork of
> [oasisresearchlab/dg-tldraw-web-view](https://github.com/oasisresearchlab/dg-tldraw-web-view),
> kept for trying ideas and for others to build on. It is not a supported product: features may
> change or break without notice, and the sync server has no login, so anyone with a canvas link
> can see and edit that canvas. Sub-canvases, nodes made on the canvas and each canvas's own node
> list (below) exist only in this fork; the hosted links in this README point at the upstream deployment, which does not have
> them.

A standalone web app that puts a **discourse graph on a real-time collaborative tldraw
canvas**. It is the web analog of the canvas in the Roam
[Discourse Graph plugin](https://github.com/DiscourseGraphs/discourse-graph/tree/main/apps/roam/src/components/canvas),
without Roam: nodes are **imported** as JSON-LD, anyone with the canvas link can place them,
annotate around them with tldraw's normal tools, and open any node in a side panel to read it.
Canvas state persists on the sync server. Nothing writes back to the source graph.

```
JSON-LD export  ──import──▶  node store (read-only in the app): the built-in web/public/graph.json,
                                     │    or a canvas's own list, imported in the browser
                                     │
                                     ▼
   Next.js app (web/)  ◀──websocket──▶  Cloudflare Worker (sync-worker/): one Durable
   tldraw canvas + custom              Object per canvas, room state in SQLite,
   discourse-node shape + side panel  images in R2
```

## Layout

| Path | What |
|---|---|
| `web/` | Next.js 16 app. `/` picks a canvas, `/c/<room>` is a canvas. tldraw 5.x. |
| `web/components/DiscourseNodeShapeUtil.tsx`, `web/lib/cardColors.ts` | The custom shape: a solid block in its type's color showing the node's label (first alias), with Show more/Hide. EVD cards show their key figure above the statement, and add a source strip (citekey opens the source) with toggles for the key figure and for the other grounding snapshots. |
| `web/lib/keyFigure.ts`, `web/lib/cardSize.ts` | Key figures: which image is a node's, whether a card shows it, attaching one by drag or menu; and how big a card is made. |
| `web/components/SidePanel.tsx` | The always-present right panel with two tabs, Explore and Node, and an "i" button (instructions placeholder). |
| `web/components/ExplorePane.tsx` | Explore tab: search (press `/`), filter by type, task (`task/*` tags), on/not on canvas, and quality (EVDs and sources); drag rows onto the canvas or press `+`. |
| `web/components/NodePane.tsx` | Node tab: the node's markdown, metadata, and linked nodes, with "on canvas" counts that jump to the cards. Long appraisal tables and Metadata start collapsed. |
| `web/components/QualityPanel.tsx`, `web/lib/quality.ts` | Quality signals after the LIVES node page: rows from the node's tags, detail (rater quotes, page crops, verifier scores, tool checks) from `web/public/quality.json`. |
| `web/components/SubpageShapeUtil.tsx`, `web/lib/subpages.ts` | Sub-canvases: the portal shape (a framed, live map of another page; click its title bar to go in), page lineage, and the actions that make them. |
| `web/components/NodeMenu.tsx`, `web/components/DraftPane.tsx`, `web/lib/drafts.ts`, `web/lib/nodeTypes.ts` | Nodes made on the canvas: the right-click items (new node, convert to node, convert labelled cards), the Node tab for editing one, and the types you can make (the graph's own plus Hypothesis and Request). |
| `web/components/NodeListBar.tsx`, `web/lib/roomGraph.ts`, `web/components/GraphProvider.tsx` | Each canvas's node list: the line at the top of Explore (Import nodes, Replace, Remove), the upload and the pointer in the room's document meta, and loading whichever list the canvas uses. |
| `web/components/SubpageUi.tsx`, `web/lib/boardFile.ts` | The breadcrumb bar on nested pages, the sub-canvas items in the right-click menu, and Import / Download board (.tldr) in the main menu. |
| `shared/` | Shape props and migrations shared by client and server, the node store types, and the JSON-LD converter (`jsonldGraph.ts`) used by both the import tool and the browser. |
| `sync-worker/` | tldraw sync backend for Cloudflare. See its README for setup. |
| `schema/` | The JSON-LD import format and context. |
| `tools/export-lives.mjs` | Exports the Living Evidence Synthesis vault build to JSON-LD. |
| `tools/import-jsonld.mjs` | Builds the built-in node store from one or more JSON-LD files (Discourse Graph or MIRA). Needs Node 22.18 or later. |
| `tools/tldraw-desktop-to-tldr.mjs` | Converts a tldraw desktop board (`.tldraw`) into a `.tldr` file for Import board. `npm run convert:tldraw -- board.tldraw` |
| `tools/export-quality.mjs` | Copies the LIVES quality-signal detail into `web/public/quality.json` (loaded on demand). |
| `data/lives.jsonld` | Sample export: the LIVES graph (913 nodes, 2759 relations, 9 tasks). |

## Run it locally

```bash
npm install
npm run dev            # http://localhost:3000, browser-local persistence, no collaboration
```

To collaborate for real, deploy the worker (one-time, ~10 minutes, see
[`sync-worker/README.md`](./sync-worker/README.md)), then:

```bash
cp web/.env.example web/.env.local   # set NEXT_PUBLIC_SYNC_URL to the worker URL
npm run dev
```

Open the same `/c/<room>` link in two browsers.

## Deploy it

1. **Sync worker (Cloudflare).** Follow `sync-worker/README.md`: `wrangler login`, enable R2 in the
   dashboard, create the two buckets, `npm run worker:deploy`. Note the printed worker URL.
   The Workers free plan is enough for a few people; a group session needs Workers Paid
   ($5 a month). See [Capacity and cost](./sync-worker/README.md#capacity-and-cost).
2. **Web app (Vercel).** Import the repo, set **Root Directory** to `web`, and add two environment
   variables: `NEXT_PUBLIC_SYNC_URL` (the worker URL) and `TLDRAW_LICENSE_KEY`
   (see below). Optionally set `NEXT_PUBLIC_DEFAULT_GRAPH` (see
   [Bring your own graph](#bring-your-own-graph)). All are build-time, so changing them needs a
   redeploy.
3. **Allowlist the web origin.** Add the Vercel origin to `ALLOWED_ORIGINS` in
   `sync-worker/wrangler.toml` and deploy the worker again.

**tldraw license key.** The tldraw SDK runs without a key on localhost only. On any other host it
hides the editor after a few seconds unless a key is set (`data-testid="tl-license-expired"` in the
DOM is the tell). Research and side projects qualify for the free hobby license, which keeps the
"made with tldraw" watermark: apply at https://tldraw.dev/get-a-license/hobby with the deployed
domain, then put the key in `TLDRAW_LICENSE_KEY` (or `NEXT_PUBLIC_TLDRAW_LICENSE_KEY`; the
plain name avoids a Vercel dashboard warning about public prefixes).

## Bring your own graph

There are two ways: give one canvas its own list in the browser, or replace the app's built-in
list for every canvas.

**One canvas.** In the canvas's Explore tab, **Import nodes…** loads a JSON-LD file: Discourse
Graph JSON-LD (the format below, which the Roam plugin exports), MIRA JSON-LD (the
[MIRA](https://mira.science) schema's context, `https://purl.org/mira-science/mira.jsonld`), or an
already converted `graph.json`. Several JSON-LD files merge into one list. The list is uploaded to
the sync worker (R2, under `graphs/`, write once) and the canvas's document points at it, so
everyone in that canvas sees it and other canvases don't. **Replace…** loads another; **Remove**
goes back to the default list, for everyone in the canvas (with an Undo). Cards already on the
canvas whose node isn't in the new list keep their last title and type, marked "not in store".
Needs the sync worker; the upload limit is 50 MB.

A canvas without its own list uses the app's default, set by `NEXT_PUBLIC_DEFAULT_GRAPH`: unset,
the built-in `web/public/graph.json`; `none`, no list (a new canvas starts with an empty Explore
tab and the core node types to make nodes with); or the URL of a `graph.json`. The fork's
deployment uses `none`.

**Every canvas (the built-in list).**

1. Produce JSON-LD in the format described in [`schema/README.md`](./schema/README.md).
   The Roam plugin's "JSON-LD (Experimental)" export works as-is. For an Obsidian vault
   built with the LIVES pipeline:
   `npm run export:lives -- path/to/lib/graph-data.generated.json --vault path/to/vault/sysrev/dgraph`.
   `--vault` reads each note's `aliases` and `taskType`, which the build JSON drops; without it,
   cards show short titles.
2. `npm run import -- data/your-graph.jsonld` writes `web/public/graph.json`. MIRA JSON-LD works
   too.
3. Optional, LIVES only: `npm run export:quality -- --lives path/to/living-evidence-synthesis`
   writes `web/public/quality.json` from the LIVES repo's `lib/quality-signal-detail.generated.json`
   (run the LIVES build first so that file is current). Page crops load from the LIVES site.
4. Redeploy the web app. Existing canvases keep working: shapes reference nodes by id and
   refresh title and color from the new store.

## Sub-canvases (multiscale boards)

A canvas can hold **sub-canvases**: a portal shape on one page opens another page of the same
room, and that page can hold portals of its own, to any depth. A portal looks like a framed card
whose body is a live, scaled map of the page it opens (shapes in place, discourse types in their
colors, images, titles where they fit). Everyone in the room sees the same nesting.

A portal and a node card are drawn to be told apart even when they share a color: a portal is a
window (white, with a title bar and a shadow), and a node is a flat block of its type's color with
no title bar, as in the Discourse Graph plugins.

- **Go in:** click a portal's title bar, or double-click it. A bar at the top shows where you are
  (`Root ▸ Cell ▸ Early endosome`), with a Back button; every segment is a link.
- **Make one:** select shapes, right-click, **Make sub-canvas from selection**. They move to a new
  page and a portal takes their place; arrows from outside re-attach to the portal. Or right-click
  empty canvas, **Add sub-canvas here**. Right-click a portal to rename it.
- **Link to one:** the URL follows the page and viewport (`?d=…`), so a copied link opens straight
  into a sub-canvas.
- **Bring a board in:** main menu, **Import board (.tldr)…**, into an empty canvas. Images in the
  file upload to the room's storage. A board made in tldraw desktop with the nested-pages
  prototype converts first: `npm run convert:tldraw -- board.tldraw` writes `board.tldr`.
  **Download board (.tldr)** saves the whole room, every page.

The data model is the one the nested-pages prototype for tldraw desktop uses: pages
stay flat siblings (the page menu still lists them all); a child page records its parent in
`page.meta.dgNested.parentPageId`; the portal is a `dg-subpage` shape whose `targetPageId` points
at the child. Deleting a portal leaves its page in place (reachable from the page menu). A canvas
holds up to 100 pages. The Explore tab's "on canvas" counts are for the page you are on.

The `dg-subpage` shape is new to the sync worker's schema, so **deploy the worker before the web
app**: the worker refuses a client whose schema it does not know.

## Key figures

A card can show one image above its statement, as **key image** does in the Discourse Graph plugins.

- **From the node list.** A node's key figure is the one it names (`keyFigure`, or schema.org
  `image`), else its first `grounding` table or figure, else the first image in its text. A crop of
  a quote is never one; it opens under the statement with its own button.
- **On evidence, shown from the start.** A new evidence card opens with its key figure. Hide or show
  it with the **Figure** / **Table** button on the card, or by right-clicking the card; other types
  have it in the right-click menu. Cards made before key figures keep their size and stay closed
  until someone opens them, and so do cards converted from something already on the canvas.
- **Your own image.** Drag an image onto any card, or select both and right-click, **Use image as
  key figure**. It replaces the node's own figure on that card (on a draft, on every copy). **Take
  image off card** puts it back on the canvas. Point at a figure for **Enlarge**.

Whether a card shows its figure is in the shape's meta (`dgKeyFigure`), with a snapshot of the
figure's address so that exports, and rooms without the list, can draw it. There is no change to the
shape's props, so the sync worker needs no deploy. Images from a node list load from wherever the
list points; only images put on the canvas are stored by the worker.

## Making nodes on the canvas

Not every node has to come from the imported graph. You can make one on the canvas, or turn
something already there into one. These **draft** nodes are stored in their cards, so they sync
to everyone in the room like any other shape. Nothing is written back to the imported graph or to
any other tool. A draft card has a dashed border and a "draft" chip. To rename one, double-click
it, press Enter with it selected, or click **Edit**, and type on the card (Enter saves, Escape puts
it back). Its type and status are in the Node tab, which Edit also opens. A change applies to
every copy of the card, on every page.

- **New node:** type a title in the Explore search box and click a type under it, or right-click
  empty canvas, **New node here**.
- **Convert:** right-click a sticky, text box, labelled shape or image, **Convert to node** (for
  an image, **Make node from image**: the image shows on the card). The text's first paragraph
  becomes the title; the rest (an evidence card's figure, reading and source lines, say) stays
  with the draft and shows under **Rest of the card** in the Node tab. Arrows attached to the old
  shape stay attached to the new card, and one undo puts it back.
- **Labelled cards:** a card whose text starts with a type code and a separator (`EVD - …`,
  `GAP: …`, also after a checkbox: `☐ CLM - …`), or that a board script tagged with
  `meta.dgKind`, converts straight to that type without the code. With nothing selected,
  **Convert labelled cards on this page** does them all at once (one undo); with a selection,
  only the selected ones.
- **Cards for nodes already in the list:** a card whose `meta.dgId` names a node in the room's
  node list (its short id, e.g. `REQ-12`, or its IRI) converts to a card of that node, the one
  Explore's **+** places, not to a draft: right-click, **Convert to REQ-12 from the node list**.
  Converting labelled cards in bulk does the same for each card that has a match, whatever its
  label says, and reports how many matched. A card with no match becomes a draft as before; to
  make a draft of one that has a match, use **Convert to a new draft**.

You can make the graph's own types, plus **Hypothesis** (HYP) and **Request** (REQ, MIRA's unit
of work someone can pick up) when the graph lacks them (`web/lib/nodeTypes.ts`). Two older labels
convert to Requests: ISS (Issue, the old name) and GAP (a measurement nobody has made yet), which
starts with the status **candidate**. A draft's status is free text, set in the Node tab and shown
on the card. A draft's shape meta records when it was made, and for a conversion what it came from, which
label and checkbox it carried, and the rest of its text (`meta.dgDraft`), for a later export to
credit. A card converted to a list node's card keeps the old shape's meta too (its `dgId`
included) and records the conversion and the card's own text in `meta.dgLinked`.

The shape gained `assetId` (for nodes made from images) and `status` (migration 3), so **deploy
the sync worker before the web app** again.

## Status

Milestone 1 (this repo): canvas route with live sync, discourse-node shape fed by an
import of the LIVES vault, sidebar, search palette, local fallback.

Milestone 2 (`notes/2026-12-06-aliases-evd-strip-panel-tabs.md`): alias text on cards, EVD
source strip and grounding snapshots, tabbed side panel with task filter, drag to canvas, and
"on canvas" counts with jump. The shape gained props (with a migration), so **deploy the sync
worker again** along with the web app. Not yet done:

Milestone 3 (`notes/2026-12-06-evd-quality-signals.md`, issue #14): quality signals on EVD
cards (headline strip and a shared Quality toggle), a Quality section in the Node tab with the
evidence behind each rating, and quality filters in Explore. The shape gained `showQuality`
(migration 2), so **deploy the sync worker before the web app** again.

- **Relation arrows** as a typed binding (the plugin's `DiscourseRelationShape`). Plain
  tldraw arrows work today; typed relations with labels from the schema are next.
- **Auth** for the sync worker. Any client that knows a room id can edit.
- Import a JSON-LD node store from the hosted app (whole tldraw boards import already: see Sub-canvases).
- **Export drafts** (as JSON-LD, with the arrows between them as relations) and show them in
  Explore. Today drafts live only on the canvas and in a downloaded `.tldr`.
- Presence names from a login instead of tldraw's random defaults.

## License

MIT. The sync worker is adapted from tldraw's MIT-licensed template; the node shape is a
port of the Apache-2.0 Discourse Graph plugin canvas. The tldraw SDK itself needs a license
key on deployed hosts; the free hobby tier shows a "made with tldraw" watermark (see Deploy it).
