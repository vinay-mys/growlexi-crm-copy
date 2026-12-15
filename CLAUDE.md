@AGENTS.md

# CLAUDE.md — GrowLexi CRM

GrowLexi CRM is the CRM for GrowLexi, an outbound lead-generation agency (reps,
managers, admins). Its home is the Outbound overview; it also
owns organizations, contacts, deals, meetings (from Fathom and the calendar,
matched to customers by attendee email), activities and tasks. It was forked from
`mongoose-crm` (itself from `meerkats-crm`), which follows the Madequa CRM (`Meerkats-Ai/pharma`), the reference
implementation of every pattern below. Architecture and data model:
[docs/PLAN.md](docs/PLAN.md).

## Architecture rule #1 — ownership split

- **This app owns its domain**: its OWN Postgres (Neon in prod, local in dev), its
  OWN auth (Neon Auth + `crm_session` JWT), and every domain entity. Meerkats NEVER
  stores our entities.
- **Meerkats.ai owns the data platform**: connector syncs, the lake (marts), the
  metrics/semantic layer, AI agents and automations.
- The integration is **server-to-server only**. The browser NEVER calls Meerkats;
  every call goes through `src/server/otter/client.ts` with the project API key.

## Brand

Follows the GrowLexi Design System (https://claude.ai/artifact/AXRTBFHVhoJYCAXBNTZi4K,
values from growlexi.com): read its README before any UI change. Logo files in
`public/brand/` (`growlexi-logo.png`; `growlexi-logo-white.png` only for charcoal bands), icon
in `src/app/icon.png` / `apple-icon.png`, all via `src/components/brand/wordmark.tsx`.
Type: Poppins only (400 body, 500 headings, 600 buttons/labels). Colours in
`src/app/globals.css`, copied from the system's tokens: mostly neutral, one lime.
Primary action and active nav = charcoal `#333333` pill with a lime `#a1dc28` label
The app is light-only (no dark theme). Lime is never text on white (1.6:1):
lime words use `lime-ink` `#4a7300`, also the link and focus colour.

## Open access (AUTH_DISABLED)

The deployed GrowLexi site runs with `AUTH_DISABLED=true` (Render env): no login,
every visitor acts as one built-in admin (`AUTH_DISABLED_EMAIL`, default
`admin@growlexi.local`, created on first use; see `src/server/auth/dev.ts`) and
`/login` redirects to `/`. Anyone with the URL has full admin access. To require
login again: enable Neon Auth on the Neon project, create an admin
(`scripts/create-admin.ts`), then delete `AUTH_DISABLED` in Render. External API
keys (`/api/v1/external/*`) are unaffected either way.

## Stack and conventions

- Next.js 16 App Router (read `node_modules/next/dist/docs/` before writing Next code,
  see AGENTS.md), Tailwind 4, shadcn/ui, next-intl (all UI copy in `messages/en.json`),
  zod for every input.
- **DDL lives in node-pg-migrate** (`migrations/`, every `up` has a `down`). Drizzle
  (`src/server/db/schema/`) is the type/query layer only. Run `npm run db:check` after
  schema changes to catch drift. Never `drizzle-kit push`.
- Layers: route handler (`src/app/api/v1/**`, built with `src/server/api/factory.ts`)
  → service (`src/server/services/`) → repository/db. Role checks only via
  `requireRole` in `src/server/auth/rbac.ts` (rep, manager, admin).
- `process.env` is read ONLY in `src/config.ts`.
- Checks before calling work done: `npm run typecheck`, `npm run lint`, `npm run db:check`.

## Prerequisites (one-time setup)

1. **A Meerkats project** for GrowLexi, created in the Meerkats dashboard. Note its id (uuid).
2. **A project-scoped API key** (`read+write`) from Meerkats dashboard → API keys. The
   secret (`mk_live_…`, or `mk_test_…` for dev) is shown ONCE. Enter it in
   **Admin → Meerkats.ai integration**, never in the client bundle or git.
3. **A webhook ingress**: in the project's `data_collector` card, create a webhook with
   slug `crm`. Put its URL (`https://<meerkats>/webhooks/dlt/crm/<projectId>`) and
   signing secret in **Events → Webhook settings**.
4. **API docs**: `GET <base>/openapi.json`, interactive at `<base>/docs`. Base URL:
   `https://o-api.meerkats.ai/api/public/v1` (local Meerkats: `http://localhost:7000/api/public/v1`).

## Meerkats client

`otterFetch()` in `src/server/otter/client.ts` sends two headers:

```
X-API-Key:     <secret key>
X-Project-Id:  <project uuid>
```

Responses are `{ success, ... }` or `{ success: false, error, statusCode }`; 429 maps
to `rate_limited`. Base URL, key and project come from `app_settings` (DB wins, env
`OTTER_*` is the fallback), so the key rotates without a redeploy. Secrets are
write-only in the UI: show the prefix and "set"; blank means keep.

## Surface 1 — Connectors (`src/server/otter/connectors.ts`, `/connectors`)

| Meerkats call | Purpose |
|---|---|
| `GET /connectors` | catalog + status, `mode` (oauth/apikey/config), `fields`, `needsAccount` |
| `GET /connectors/:platform/authorize?return_url=<app>/connectors` | provider consent URL |
| `POST /connectors/oauth/complete` `{state, code, extras?}` | BYO-OAuth completion, called by `GET /connect/callback` |
| `POST /connectors/:platform/connect` `{credentials, label?}` | apikey/config platforms (e.g. Fathom) |
| `GET /connectors/oauth-apps` · `PUT/DELETE /connectors/oauth-apps/:platform` | bring-your-own OAuth app |
| `GET /connectors/ad-connections` · `POST /connectors/:platform/bind-account` | ad-account picker; binding starts the first sync |
| `DELETE /connectors/:platform` | disconnect (synced data is kept) |

Two redirect modes per platform: *managed* (Meerkats' callback, bounces back with
`?connected=` / `?error=`) or *BYO app* (provider → our public `/connect/callback`,
which forwards `{state, code}` server-side). Treat `state` as opaque: it is
Meerkats-HMAC-signed, single-use, 10-min TTL and project-bound.

## Surface 2 — Marts & metrics (`src/server/otter/metrics.ts`, `/dashboard`)

The dashboard (`src/server/services/meerkats-summary.service.ts`) shows the agency view from
these aggregates: outbound totals and funnel, open Action Centre items by kind, top campaigns,
deliverability (bounce rate per sender, worst campaigns with 5,000+ sent, mailboxes) and Apollo
prospecting. The old `/analytics` metrics explorer was removed and redirects to `/dashboard`.
EmailBison per-step stats and Master Inbox pipeline value come back empty for this project, so
neither is shown.

- `GET /metrics/catalog`, `POST /metrics/query` `{ metrics[], groupBy?, orderBy?, limit?, dateRange? }`
- Presets: `GET /metrics/revenue-by-channel`, `/metrics/revenue-by-month`, `/metrics/recommendations`
- Optional: onboard this app's Postgres as a custom source (read-only DSN) so CRM data gets marts too.

## Graph view (`src/server/services/graph.service.ts`, `/graph`; `/connections` redirects)

Shows which source feeds which records (organizations, contacts, deals by `external_source`, else
"crm"; campaigns by platform; meetings by meeting source; open action items by platform) and how
records link (campaigns → client organizations and action items, meetings → organizations,
organizations → contacts and deals). Plain server-rendered SVG (`src/components/relationship-graph.tsx`).
Every node drills down via `?source=`, `?entity=` and `?group=` to a breakdown, linked counts and
the records themselves. Reads only this app's Postgres.

## Surface 3 — Agents & chat (`src/server/otter/{chat,automations,agents,approvals}.ts`)

- `GET /models`, `POST /chat/ask` `{ query, model? }` (the *Ask AI* page). Meerkats' `/chat/ask`
  fails for this project's outbound marts, so when an **Anthropic API key** is set (Admin →
  Meerkats.ai integration, write-only; env `ANTHROPIC_API_KEY` fallback) analytics questions go
  to `src/server/services/analytics-chat.service.ts` instead: Claude (`claude-opus-5-5` default,
  Sonnet/Haiku 5.5 selectable) with one `query_metrics` tool over `POST /metrics/query` and the
  metric catalog. Automation authoring still goes to Meerkats.
- Authoring: `GET /automations/bindable-events` → `POST /automations/author` →
  `POST /automations/validate-flow` → `POST /automations/flows`
- Ops: `GET /agents`, `GET /agents/:key/automation-config|automation-logs`,
  `POST /agents/:key/run|enable|disable`, `GET /automations/staged` +
  `POST /automations/staged/:id/approve|reject` (approvals inbox)

## Surface 4 — Events → Meerkats automations (`src/server/events/`)

Automations trigger on **application events emitted by services**, never DB triggers.

1. **Catalog** (`catalog.ts`): `crm.<entity>.<action>`, payload validated at emit time.
   Current keys: `crm.organization.created`, `crm.organization.stage_changed`,
   `crm.contact.created`, `crm.deal.created`, `crm.deal.stage_changed`,
   `crm.meeting.ingested`, `crm.meeting.scheduled`, `crm.meeting.unmatched_attendees`,
   `crm.activity.logged`, `crm.task.created`. Add new ones here first.
2. **Transactional outbox** (`outbox.ts`): emit inside the same transaction as the
   domain write. The drainer (`publisher.ts`, every 30s via `src/instrumentation.ts`,
   or `npm run outbox:publish`) delivers with retries and logs per-event status.
3. **Delivery**: POST to the `crm` webhook with `X-Webhook-Signature: <hex
   HMAC-SHA256(secret, raw body)>` and `X-Webhook-Key: <secret>`. Body:
   `{ "event_type": "<entity>.<action>", "data": { …full record…, "change_log": […] } }`.
   Always send the full record so automations never need a read-back.
4. Meerkats normalizes under the `crm` slug, so `crm.<entity>.<action>` shows up in
   `GET /automations/bindable-events`.
5. **Admin controls** on `/events`: per-event enable/disable, custom events, and
   webhook URL + secret (rotation without redeploy).

Meerkats flows call back into this app through `/api/v1/external/*` with a
`crm_live_` key (Admin → API keys). See docs/PLAN.md §3–4.

## Surface 5 — Outbound overview & Action Centre (`src/server/services/outbound.service.ts`)

The agency view across clients and sending platforms (SmartLead, Instantly,
EmailBison, HeyReach, Master Inbox). Meerkats' public API only exposes
campaign-level metrics, so the CRM keeps its own normalised copy, pushed by one
Meerkats flow per platform with a `crm_live_` key (scope `write`):

| Endpoint | Body | Notes |
|---|---|---|
| `POST /api/v1/external/outbound/campaigns` | `{ platform, campaigns: [{ externalId, name, status?, client?: {domain?, name?}, daily?: [{day, sent, delivered, replies, positiveReplies}] }] }` | upserts; `client` matches an existing organization by domain, then name (never creates one); a client assigned in the CRM always wins |
| `POST /api/v1/external/outbound/replies` | `{ platform, replies: [{ campaignExternalId, externalId, prospectEmail, receivedAt, sentiment?, isPositive?, snippet?, respondedAt? }] }` | `respondedAt` null = still awaiting |
| `POST /api/v1/external/outbound/leads` | `{ platform, leads: [{ campaignExternalId, email, firstContactedAt? }] }` | feeds duplicate detection |

Every push re-runs detection (also `POST /api/v1/outbound/actions/detect`, the
Re-scan button). Detectors, thresholds at the top of the service:
- **Positive reply awaiting response** (high): positive reply, no `respondedAt`, last 30 days. Auto-resolves when answered.
- **Potential duplicate outreach** (medium): same email in 2+ campaigns within 30 days. Auto-resolves when it no longer is.
- **Campaign performance decline** (medium ≥60% drop, else low): reply rate this 7 days ≤ 60% of the previous 7, both ≥100 delivered.

- **Master Inbox label needs a reply** (high): from the Meerkats pull, `masterinbox_labelled_prospects` by label and inbox (`INBOX_LABELS`: "Human in the loop", "Activated"). Counts only (no emails), so one item per label and inbox per ISO week, counting the last 7 days; auto-resolves when that count is zero or the week ends.

Items are idempotent per `dedupe_key`; re-detection never reopens one a person
resolved or dismissed. Each new item emits `crm.action_item.created`.
"Investigate" opens `/action-centre/[id]`, which sends the item's context to
Meerkats `chat/ask` and stores the answer on the item. Pages: `/outbound`,
`/action-centre`. Demo data for LOCAL dev: `npm run db:seed:outbound`.

## Surface 6 — CRM sync: organizations, contacts, deals (`src/server/services/crm-sync.service.ts`)

A Meerkats flow per source system (Apollo first) pushes CRM records with a
`crm_live_` key (scope `write`). Every body is `{ source, <records>: [...] }`;
`source` ("apollo") plus each record's `externalId` is its link back
(`external_source` / `external_id` columns, unique together).

| Endpoint | Max rows | Matches on | On a match |
|---|---|---|---|
| `POST /api/v1/external/organizations` | 200 | externalId → domain | fill empty fields only |
| `POST /api/v1/external/contacts` | 500 | externalId → email (or alias); needs one of them | fill empty fields only |
| `POST /api/v1/external/deals` | 200 | externalId only (required) | name, stage, amount, currency, probability, close date follow the source; links/notes fill-only |

- References: `organization: {externalId?, domain?, name?}`, `primaryContact: {externalId?, email?}`;
  `ownerEmail` maps to an active CRM user (unknown → unowned). A CRM edit always wins on organizations and contacts.
- Rows are upserted one by one: the response is `{created, updated, unchanged, failed, results[]}`
  and a bad row never sinks the batch. New records emit the usual `crm.*.created`
  events; a stage change emits `crm.deal.stage_changed` (a lost deal with no reason gets "Marked lost in <source>").

## Surface 7 — Meerkats pull, key only (`src/server/services/meerkats-pull.service.ts`)

Meerkats' public API has NO record-level reads (probed: only `/metrics/*` returns data),
so the pull uses `POST /metrics/query` with the project key and takes what totals give:

- **Organizations**: company names from Apollo (`apollo_new_contacts` by `organization_name`)
  and Master Inbox (`masterinbox_prospects_added` by `company_name`), deduped by lowercased
  name, skipping junk names. Name only: no domain, contacts or deals exist in the API.
  Apollo is read in date slices (`startDate`/`endDate`, halved until each slice is under the
  5,000-row cap) so every company comes through. Each company's **stage** follows its most
  advanced Apollo contact stage (Acquired → customer; Activated, Replied → engaged; else
  prospect). `organizations.stage_source` records who set it: the pull only changes stages it
  set (`apollo`) or nobody set; a stage chosen in the CRM (`crm`) always wins.
- **Outbound campaigns**: lifetime totals per campaign in `outbound_campaign_totals`.
  EmailBison: its own sent/bounces/replies/interested. Instantly: sent/bounces, with replies
  and positives from Master Inbox (`campaign_source = instantly`). Other Master Inbox senders
  (google, outlook, custom) become `masterinbox` campaigns. Each pull adds the change since
  the last one to that day's `outbound_campaign_daily`, so dated history builds up from the
  second pull. The Outbound overview's default **All time** range reads the totals.
- **Date ranges**: each pull also stores Meerkats' preset ranges (last 7/30/90 days) in
  `outbound_campaign_windows` (replies and positives per campaign, from Master Inbox's dated
  reply log) and `outbound_platform_windows` (emails sent; only Instantly reports sending by
  date). The 7d/30d/90d views read these. EmailBison sending has no dates in Meerkats, so its
  sends in those views come from the pull's own daily changes (`outbound_campaign_daily`),
  labelled "tracked since <first pull>" until that history covers the range; meanwhile the
  reply rate uses Instantly only. Custom ranges use the daily changes.
- Runs: one minute after start, then every 6h (skips if one ran in the last hour), and
  **Sync from Meerkats** on `/outbound` (`POST /api/v1/admin/meerkats-pull`, manager/admin).
  Each run is logged in `meerkats_pull_runs`. Pulled records emit no `crm.*` events.

## Required admin settings (DB-stored, editable in-app, env fallback)

| Setting | Where | Used by |
|---|---|---|
| Meerkats API base URL, project id, API key (write-only) | Admin → Meerkats.ai integration | every S2S call |
| Anthropic API key (write-only) | Admin → Meerkats.ai integration | Ask AI analytics answers |
| Webhook URL + signing secret (write-only) | Events → Webhook settings | event delivery |
| Per-platform OAuth apps | Connectors (stored in Meerkats, not locally) | BYO OAuth connects |
| `crm_live_` keys for Meerkats flows | Admin → API keys | external API |

## Security invariants

- The Meerkats API key, Anthropic key and webhook secret never reach the browser, logs or git.
  `writeAudit` masks any body field named `*key`, `*secret`, `*token` or `*password`.
- Secret inputs are write-only (prefix shown, blank = keep).
- `/connect/callback` holds no secrets and only forwards signed state.
- Mutating Meerkats calls go through admin-gated, audited routes (`src/server/audit/log.ts`).

## Local dev

- `cp .env.example .env`, `createdb growlexi_crm`, `npm run db:up && npm run db:seed`,
  `npm run dev -- -p 3400`. `DEV_AUTH_EMAIL=admin@growlexi.local` skips login in dev.
- Against a local Meerkats: base URL `http://localhost:7000/api/public/v1` with a
  `mk_test_…` key. OAuth `return_url` / BYO callback use `http://localhost:3400`.
