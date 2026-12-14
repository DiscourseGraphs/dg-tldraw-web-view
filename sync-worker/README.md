# dg-canvas-prototype-sync (Cloudflare Worker)

Hosts the real-time rooms for the canvas. Adapted from tldraw's `sync-cloudflare`
template (MIT): one Durable Object per room, room state in DO SQLite storage, image
uploads in R2. The project-specific parts are `worker/schema.ts` (registers the
`discourse-node` shape so the server validates it), `worker/cors.ts` (origin allowlist) and
`worker/graphUploads.ts` (`/api/graphs/:id`: a canvas's own node list, JSON up to 50 MB, stored in
the same R2 bucket under `graphs/`, write once, not parsed by the worker).

## One-time setup

1. Create a Cloudflare account and install Wrangler (already a dev dependency here):
   `npx wrangler login`
2. Create the R2 buckets named in `wrangler.toml`:
   `npx wrangler r2 bucket create dg-canvas-prototype-assets` and
   `npx wrangler r2 bucket create dg-canvas-prototype-assets-preview`
   (R2 needs to be enabled once in the dashboard; the free tier is enough.)
3. Edit `ALLOWED_ORIGINS` in `wrangler.toml` to include the deployed web app origin.
4. Deploy: `npm run worker:deploy` from the repo root. Wrangler prints the worker URL,
   e.g. `https://dg-canvas-prototype-sync.<account>.workers.dev`.
5. Put that URL in the web app's `.env.local` as `NEXT_PUBLIC_SYNC_URL`.

Durable Objects with SQLite storage run on the Workers free plan, which is enough for trying
the canvas with a few people. A group session needs Workers Paid: see
[Capacity and cost](#capacity-and-cost).

## Local development

`npm run worker:dev` serves the worker on `http://localhost:5172`. Point the web app at it
with `NEXT_PUBLIC_SYNC_URL=http://localhost:5172`. Without the variable the web app falls
back to browser-local persistence (no collaboration).

## Capacity and cost

Estimates from reading the tldraw sync source (5.6.2) and Cloudflare's pricing pages on
2026-12-06. They have not been load-tested.

**What uses quota**

- **Requests.** Each client sends up to 30 WebSocket messages a second while anyone else is in
  the room (cursor moves count), and 1 a second when alone. Cloudflare bills 20 incoming
  messages as 1 Durable Object request. Outgoing messages and the 5-second pings are free.
- **Rows written.** Every shape change is written to SQLite at once: about 3 rows for one
  shape (the record, its index entry, the room clock), up to 30 times a second during a drag.
  Dragging a selection of *n* shapes writes about 2*n* + 1 rows per update. Cursors are not
  stored.
- **Duration.** A room is billed for 128 MB while it is awake. It hibernates when nobody sends.

**Free plan: small tests only.** The daily caps are 100,000 requests and 100,000 rows written,
resetting at 00:00 UTC. 100,000 rows is about 18 minutes of card dragging summed over everyone
in every room. Once a cap is reached, further operations fail until the reset, so edits stop
saving mid-session.

**Workers Paid: $5 a month.** It includes 1 million Durable Object requests, 50 million rows
written, and 400,000 GB-s of duration per month. Overage is $0.15 per million requests, $1.00
per million rows, and $12.50 per million GB-s. Upstream's hosted deployment
(`dg-tldraw-sync.dg-sync-worker.workers.dev`) moved to Workers Paid on 2026-12-06.

One session of 30 people for 90 minutes, each sending half the time, with 5 people dragging at
any moment:

| Meter | Session use | Share of monthly allowance |
|---|---|---|
| Requests | 2.4 million messages = about 120,000 requests | 12% |
| Rows written | about 2.4 million | 5% |
| Duration | about 700 GB-s | under 1% |

About eight such sessions a month fit inside the $5. Each one beyond that costs about $0.02 in
requests. Splitting people across rooms does not change the total.

R2 (pasted images, imported node lists) and the Vercel-hosted web app are not counted here.
Image uploads and node lists (LIVES, the largest so far, is 14 MB) are small next to R2's free
10 GB.

**Before a large session**

- Set a spend limit in the Cloudflare dashboard (Billing → Spend limits). The worker has no
  auth, so anyone with the URL can generate traffic.
- Do not deploy the worker or the web app during the session. A worker deploy drops every
  socket, and a schema change makes every client reload.
- Share the full `/c/<room>` link on the production domain. A typed room name with a typo opens
  a different room, and preview domains fail the tldraw license and the origin allowlist.
- Export a `.tldr` from the tldraw menu before and after. Everyone can edit everything, undo
  is per person, and there are no server-side backups yet.

## Not done yet

- **Auth.** Any client that knows a room id can join and edit. Next step is a short-lived
  token minted by the web app (e.g. from a Supabase session) checked in `handleConnect`.
- Read-only sessions, per-room permissions.
