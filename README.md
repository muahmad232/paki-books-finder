# KitabKhoj

**Find a book across Pakistani bookstores from one reading room.**

KitabKhoj searches selected retailers on demand and brings their listings into one responsive interface. Search by title, author or ISBN, compare editions and PKR prices, check reported availability, and follow a link to buy from the original store. The frontend has a literature-inspired Reading Room design with a Pakistani architectural touch.

The project uses **React + TypeScript + Vite** for the frontend and **Express + Node.js + TypeScript** for the backend. Production search jobs and caches use **Redis/BullMQ**; **Supabase PostgreSQL** stores observed listings in the dedicated **`pakistanbooks` schema**.

KitabKhoj does not process orders or payments. Retailer stock and prices are observations at the displayed check time, not a fulfillment guarantee. A failed source is shown as unavailable to check, rather than reported as having no books.

## Contents

- [Features](#features)
- [Architecture and backend workflow](#architecture-and-backend-workflow)
- [Bookstore coverage](#bookstore-coverage)
- [Repository layout](#repository-layout)
- [Run locally](#run-locally)
- [Environment configuration](#environment-configuration)
- [API reference](#api-reference)
- [Data and caching](#data-and-caching)
- [Testing and diagnostics](#testing-and-diagnostics)
- [Deploy on Render and Vercel](#deploy-on-render-and-vercel)
- [Troubleshooting](#troubleshooting)
- [Extending the project](#extending-the-project)
- [Limitations](#limitations)

## Features

- On-demand searches across multiple bookstore websites without owner-issued retailer API keys.
- Progressive results: cards appear as individual stores finish, with source-level progress and failures.
- Server-sent events (SSE), with a polling fallback when streaming disconnects or is unavailable.
- Filters for stock, retailer, book format, language and PKR price range, plus price sorting.
- Paperback, hardcover, board book, spiral-bound, e-book, audiobook, box set and other/unknown format labels where evidence is available.
- Edition-specific price, binding, stock and purchase links; missing metadata remains explicitly unknown.
- Shareable search/filter URLs and layouts for mobile, tablet and desktop.
- Cached source results, concurrent-search deduplication, bounded queues and per-retailer pacing.
- Health endpoints, connection checks, synthetic tests and explicit live-source audit commands.

Frontend routes: `/` (landing page), `/find`, `/search?q=...`, `/multi-book`, `/bookstores`, and `/how-it-works`.

**Find multiple books** (`/multi-book`) accepts all 2–20 distinct titles or ISBNs in one batch request, with one combined results stream and polling fallback. A Redis-backed dispatcher incrementally feeds bookstore tasks through the bounded queue; the Render blueprint retains two active source checks globally. Results are grouped by bookstore: a complete group needs a distinct product link for every requested book. All-in-stock groups appear first; complete listings with unknown/sold-out/pre-order stock are explicitly labelled separately. Partial groups and failed checks remain visible without claiming missing books are unavailable. Users can choose bookstores, add/remove rows, cancel live checks, and search the list again. Cancellation stops browser requests/updates, not already accepted shared backend jobs. Results are candidate matches to verify at the store, not a combined shopping cart or a guarantee of availability.

On `/find`, visitors can choose bookstores before submitting their first search, or cancel draft selections without sending a search request. Results show all returned stock statuses by default with explicit badges; **In stock only** remains an opt-in filter. Found/shown counts and a visible filter-reset action keep matches discoverable without opening the coverage note. **Cancel search** stops the browser's pending request/live updates and retains received results; **Start search** submits again. Already accepted shared backend jobs are not deleted or cancelled by this client-side control.

## Architecture and backend workflow

The diagram below describes the **Redis-backed production path**. GitHub renders the Mermaid diagrams directly.

```mermaid
flowchart TD
    Browser["React frontend / Vercel"]
    API["Express API / Render<br/>CORS, validation and rate limits"]
    Coordinator["Search coordinator<br/>Normalize query and reuse active searches"]
    Queue["BullMQ priority queue<br/>One task per selected store"]
    Worker["Search worker<br/>Bounded concurrency"]
    Cache{"Cached store result?"}
    HTTP["Store HTTP layer<br/>Robots policy, pacing, cooldowns and timeouts"]
    Stores["Public retailer pages<br/>Search HTML, catalogue JSON and sitemaps"]
    Parser["Parse and normalize<br/>Match books and preserve edition evidence"]
    Publish["Publish source result<br/>Keep failures distinct from no match"]
    Redis[("Redis<br/>Jobs, results, caches and locks")]
    DB[("Supabase PostgreSQL<br/>pakistanbooks schema")]
    View["Filtered snapshot API<br/>SSE or polling"]

    Browser -->|"POST /api/v1/searches"| API
    API --> Coordinator
    Coordinator <-->|"Active-search lookup and lock"| Redis
    Coordinator --> Queue
    Queue <-->|"Queue storage"| Redis
    Queue --> Worker
    API -->|"202: search ID and result links"| Browser
    Worker --> Cache
    Cache <-->|"Read source cache"| Redis
    Cache -->|"Hit"| Publish
    Cache -->|"Miss"| HTTP
    HTTP <-->|"Shared pacing and cooldowns"| Redis
    HTTP <-->|"Bounded public requests"| Stores
    HTTP --> Parser
    HTTP -->|"Timeout, denial or source failure"| Publish
    Parser --> Publish
    Publish -->|"Update job; cache successful source lookups"| Redis
    Publish -->|"Then record uncached observations"| DB
    Browser -->|"GET results or events"| View
    View -->|"Read current job"| Redis
    View -->|"Progress, offers and source states"| Browser
```

1. **Validate and coordinate.** Express validates the query, selected sources and filters. It applies API rate limits and joins an equivalent in-progress search when possible.
2. **Queue work.** Each selected store gets its own task. Source priorities favor faster connectors; `STORE_CONCURRENCY` bounds simultaneous tasks. The API returns HTTP **202** with a search ID rather than waiting for every retailer.
3. **Use cached observations.** A worker checks the store/query cache. A cache hit retains its original check time. A miss triggers the store connector.
4. **Fetch public information.** Connectors use allowed search pages, storefront catalogue JSON, structured product data and bounded sitemap discovery. The shared HTTP layer checks robots policies, limits response size and redirects, paces requests, and records HTTP 429 cooldowns.
5. **Preserve evidence.** Parsing keeps prices, binding, stock and URLs attached to the correct listing/variant. Unknown stock or format is not guessed. A source can finish with a match, a no-match result or a specific failure.
6. **Publish before bookkeeping.** The worker updates live result state before recording the uncached observation in PostgreSQL. A slow or failed persistence write therefore does not hide a result already published to the search.
7. **Deliver progressive views.** The SSE endpoint reads the job repeatedly and emits snapshots as it changes. The browser falls back to five-second polling if needed. Changing view filters uses the same job without re-fetching stores.

```mermaid
sequenceDiagram
    participant User as Browser
    participant API as Express API
    participant State as Redis
    participant Worker as BullMQ worker
    participant Store as Retailer
    participant DB as PostgreSQL

    User->>API: POST search query, sources and filters
    API->>State: Create/reuse job and enqueue store tasks
    API-->>User: 202 + search ID + result links
    User->>API: Open events stream
    API->>State: Read current job
    API-->>User: Initial snapshot
    loop Each selected source
        Worker->>State: Check source cache
        alt Cache hit
            State-->>Worker: Previous observation + original timestamp
        else Cache miss
            Worker->>Store: Allowed, paced public request
            Store-->>Worker: HTML / JSON / source error
            Worker->>Worker: Parse, match and normalize
        end
        Worker->>State: Publish source completion
        opt Uncached result
            Worker->>DB: Record listings and source check
        end
        API->>State: Read updated job
        API-->>User: Updated snapshot or complete event
    end
    Note over User,API: Poll result snapshots if SSE disconnects
```

**Process modes:** `SERVICE_ROLE=standalone` runs the API and worker together, as used by the single Render service. Separate `api` and `worker` processes require Redis and matching connection/prefix settings; the worker heartbeat is part of API-only readiness. Without Redis, standalone mode uses an in-process queue and memory state for development. Memory jobs disappear on restart and cannot coordinate replicas.

## Bookstore coverage

The registry retains **36 entries: 30 enabled sources and six suspended/restricted/retired records kept for history**. Only the 30 enabled sources appear in the public directory; seventeen are selected by default. Registration does not mean a connector is reliable for every book, region or hosting provider.

| Group               | Stores                                                                                                                                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default selection   | Book Corner, Readings, Liberty Books, SuperBooks, Books Turner, Sang-e-meel, Vanguard Books, Book Eve, CBPBOOK, Bukhari Books, KitabX, Booktopia, StudentStore, Citi Books, Linkshop, Maktaba-e-Danyal, Jumhoori Publications |
| Optional candidates | Bookberry, Gufhtugu, CSS Point, Kitab Show, Online Bookshop.Pk, Kitab Markaz (.shop), Kitabain, Oxford University Press Pakistan, Daastan, Faisal Kitab Ghar, Unique Books House, Kitabistan, Ilmi Book House |
| Not listed or searched | Ferozsons, Paramount Books and Books Villa (repeated rate limits); Saeed Book Bank (expired certificates); Darussalam (source restriction); Kitab Markaz (.com) (no longer a bookstore) |

Readings uses the unauthenticated catalogue JSON consumed by its storefront; no owner-issued key is required. Its PKR list price is labelled accordingly. Shopify connectors first inspect scoped search-card/variant data, while other connectors use public GET-form discovery, structured data and product pages. Sitemap fallbacks inspect a bounded portion of the catalogue; an incomplete search is not advertised as an exhaustive no-match.

KitabX and Booktopia use their storefront's public JSON searches. Linkshop and Maktaba-e-Danyal use OpenCart searches; Kitabain and Faisal Kitab Ghar have dedicated HTML routes. Daastan uses its observed read-only POST search, preserving paperback and e-book offers separately. Sitemap discovery supports advertised roots, bounded nested indexes and storefront-specific product URLs. Oxford uses bounded allowed category pages. `kitabmarkaz.com` is retired because it no longer serves bookstore content; it is neither searched nor linked in the public directory. The `.shop` source remains separate.

Sang-e-meel can read variant price, ISBN and stock from the documented public Shopify Ajax Product API. It retains an existing listing with unknown stock if enrichment is rate-limited, without switching endpoints after a denial. Ilmi Book House is an optional, search-card-only source: matching books and prices are retained without relying on its intermittently rate-limited product routes. It is a separate active retailer, not the closed Ilmi Kitab Khana publisher storefront. Suspended sources require revalidation before being re-enabled; a rate limit is not a claim that a retailer is permanently offline.

See [measured source coverage](backend/SOURCE_COVERAGE.md), [the source registry](backend/src/stores.ts), or `GET /api/v1/stores` for details and source IDs. The coverage report records previous measurements, not a live uptime promise. Audit again from the deployed host before claiming support.

## Repository layout

```text
.
├── README.md                     Project overview and architecture
├── DEPLOYMENT.md                 Render + Vercel dashboard walkthrough
├── backend/
│   ├── src/
│   │   ├── server.ts             HTTP process and graceful shutdown
│   │   ├── worker.ts             Separate worker entry point
│   │   ├── app.ts                Routes, validation, CORS, rate limits and SSE
│   │   ├── search.ts             Coordination, BullMQ tasks, caching and views
│   │   ├── state.ts              Redis state / local memory fallback
│   │   ├── connectors.ts         Retailer retrieval strategies
│   │   ├── http.ts               Robots-aware, paced and bounded HTTP requests
│   │   ├── parser.ts             Product parsing and search discovery
│   │   ├── listings.ts           Storefront listing and catalogue extraction
│   │   ├── sitemaps.ts            Bounded sitemap discovery
│   │   ├── filters.ts            Canonical formats and server-side filtering
│   │   ├── stores.ts             Source definitions and priorities
│   │   ├── database.ts           PostgreSQL persistence and verified TLS
│   │   └── config.ts             Environment validation and defaults
│   ├── migrations/               SQL confined to pakistanbooks
│   ├── certs/                    Public database CA certificate
│   ├── compat/                   Local parser dependency compatibility package
│   ├── test/                     Synthetic backend tests
│   ├── scripts/                  Compiled-server smoke check
│   ├── openapi.yaml              API specification
│   ├── render.yaml               Single-service Render Free blueprint
│   ├── Dockerfile                Optional backend container packaging
│   └── .env.example              Backend configuration template
└── frontend/
    ├── src/                      Pages, components, filters and API transport
    ├── public/                   Static assets
    ├── scripts/                  Deployment environment checks
    ├── tests/                    Playwright browser tests
    ├── vercel.json               Vercel build and SPA routing
    ├── vite.config.ts            Local dev API proxy and unit-test configuration
    └── .env.example              Public API-origin template
```

## Run locally

Use **Node.js 22.14 or newer within major version 22**, plus npm. Both folders have their own package and lock files; there is no root npm application to start.

```sh
git clone https://github.com/muahmad232/paki-books-finder.git
cd paki-books-finder
```

### 1. Start the backend

In the first terminal:

```sh
cd backend
npm ci
```

Copy `.env.example` to `.env` **only if `.env` does not already exist**. In PowerShell:

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

For a local preview, leave `DATABASE_URL` and `REDIS_URL` blank, keep `REQUIRE_DATABASE=false`, `REQUIRE_REDIS=false`, and use `SERVICE_ROLE=standalone`. This searches stores but does not persist observations or jobs across restarts. Configure a real contact in `CRAWLER_USER_AGENT` before retailer requests.

For database-backed development, set `DATABASE_URL` first and run:

```sh
npm run db:migrate
```

Then start the backend:

```sh
npm run dev
```

The default API origin is `http://localhost:4000`. Visit `/health/ready` and `/api/v1/stores`. If production services are required by your environment, supply working database/Redis credentials rather than using the preview configuration.

### 2. Start the frontend

In a second terminal, starting at the repository root:

```sh
cd frontend
npm ci
npm run dev
```

Open **http://localhost:5173**. The dev server proxies `/api` to the backend on port 4000, so no frontend `.env` is needed for this default local setup. A production build/preview does not include that development proxy.

## Environment configuration

Use [backend/.env.example](backend/.env.example) and [frontend/.env.example](frontend/.env.example) as the configuration references. Keep actual values in ignored local files or provider environment settings. Never commit connection strings, private keys or admin credentials.

### Backend essentials

| Variable                            | Purpose and default                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `HOST`, `PORT`                      | Listen address; defaults `0.0.0.0:4000`. Render supplies `PORT`.                                                               |
| `NODE_ENV`                          | `development`, `test` or `production`.                                                                                         |
| `CORS_ORIGINS`                      | Comma-separated exact frontend origins; local defaults include ports 5173 and 3000. No wildcard preview-domain matching.       |
| `SERVICE_ROLE`                      | `standalone` by default; `api` or `worker` for split services.                                                                 |
| `DATABASE_URL`                      | PostgreSQL URI; use Supabase's session pooler for an appropriate persistent IPv4 connection. Not an anon/service-role API key. |
| `DATABASE_SSL`                      | `true`; validates the TLS certificate using the bundled public Supabase CA for recognized endpoints.                           |
| `DATABASE_SSL_CA_FILE`              | Optional custom CA file available on the running host; do not copy a local Windows path to Render.                             |
| `DATABASE_POOL_MAX`                 | `5` locally; the Render blueprint uses `2`.                                                                                    |
| `REDIS_URL`                         | Native `redis://` or TLS-enabled `rediss://` endpoint. HTTP/REST-only Redis endpoints do not support this BullMQ integration.  |
| `REDIS_PREFIX`                      | Namespace for state and queues; default `pakistan-books`. Use separate prefixes for local, preview and production workers.     |
| `REQUIRE_DATABASE`, `REQUIRE_REDIS` | `false` locally; set both `true` for the documented production deployment.                                                     |
| `CRAWLER_USER_AGENT`                | Honest service identity and one monitored contact email. No email password is used.                                            |
| `ADMIN_API_KEY`                     | Optional server-only secret required for forced refresh; an empty value disables forced refresh.                               |
| `TRUST_PROXY`                       | `false` locally or a verified trusted-hop count behind an ingress proxy. The direct Render setup uses `1`.                     |
| `DEFAULT_STORE_IDS`                 | Optional comma-separated override of the seventeen default sources; IDs must be enabled. Remove any suspended IDs from existing overrides. |

Supabase migrations and application queries use **`pakistanbooks`**, not `public` or other application schemas. The migration connection needs schema/table permissions. Redis should use `noeviction` and appropriate persistence. Enable TLS at the Redis provider before using its TLS URI; changing the scheme alone does not turn TLS on. URL-encode special characters in connection-string passwords.

### Search limits and cache defaults

| Variable                                      | Application default                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| `STORE_CONCURRENCY`                           | 4 store tasks; Render Free blueprint uses 2                                          |
| `MAX_PENDING_TASKS`                           | 500; Render Free blueprint uses 120                                                  |
| `HTTP_TIMEOUT_MS`                             | 20,000 ms per network request                                                        |
| `PER_STORE_BUDGET_MS`                         | 120,000 ms per connector task, including waits                                       |
| `SOURCE_RETRY_WAIT_MS`                        | 65,000 ms maximum retry wait within the task budget                                  |
| `DOMAIN_INTERVAL_MS`                          | At least 2,500 ms between requests to a configured source, or its longer crawl delay |
| `MAX_CANDIDATES_PER_STORE`                    | 3 listings/candidate product pages                                                   |
| `RESULT_CACHE_SECONDS`                        | 600 seconds for a source lookup that returned listings                               |
| `NO_MATCH_CACHE_SECONDS`                      | 120 seconds for an explicit source no-match                                          |
| `JOB_TTL_SECONDS`                             | 3,600 seconds for search state                                                       |
| `SITEMAP_MAX_SHARDS`, `SITEMAP_CACHE_SECONDS` | 3 shards; 21,600 seconds                                                             |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`      | 30 API requests per client per 60,000 ms                                             |
| `CHECK_RETENTION_DAYS`                        | 30 days; old source-check rows are pruned during startup                             |

An SSE connection closes after completion or three minutes. The frontend can continue via polling and watches a job for up to twenty minutes. A source's per-store budget does not include time waiting in the queue, so large selections can take longer than one store timeout.

### Frontend environment

The only application setting is **`VITE_API_BASE_URL`**, the backend's public origin:

```dotenv
VITE_API_BASE_URL=https://YOUR-ACTUAL-SERVICE.onrender.com
```

Do not append `/api`. Leave it empty for the default local dev proxy. Vite exposes `VITE_*` values to browser code, so backend secrets belong on the backend host. The Vercel build validates the origin and catches common exposed credential names/URIs; it accepts platform metadata without a fixed allowlist. This check is not a complete secret scanner. Changing the public origin requires a frontend rebuild.

## API reference

See [OpenAPI](backend/openapi.yaml), [REST client examples](backend/requests.http) and the [backend guide](backend/README.md) for more detail.

| Method | Endpoint                       | Purpose                                                    |
| ------ | ------------------------------ | ---------------------------------------------------------- |
| GET    | `/`                            | API metadata                                               |
| GET    | `/health/live`                 | Process liveness                                           |
| GET    | `/health/ready`                | Configured dependencies and worker readiness               |
| GET    | `/api/v1/stores`               | Source IDs, defaults, verification notes and enabled state |
| POST   | `/api/v1/searches`             | Create/join a search; returns HTTP 202                     |
| GET    | `/api/v1/search?q=...`         | Convenience search creation endpoint                       |
| GET    | `/api/v1/searches/{id}`        | Current result snapshot                                    |
| GET    | `/api/v1/searches/{id}/events` | SSE snapshots and completion                               |

### Create a search

POST the following JSON to `/api/v1/searches`:

```json
{
  "query": "Atomic Habits",
  "storeIds": ["readings", "bookcorner", "liberty"],
  "availability": "in_stock",
  "filters": {
    "formats": ["paperback", "hardcover"],
    "language": "en",
    "minPrice": 500,
    "maxPrice": 3000,
    "sort": "price"
  }
}
```

`query` must be 2–240 characters. Omit `storeIds` to use configured defaults, and omit `filters` for an unfiltered view beyond the default in-stock selection. `availability: "all"` retains other stock states. `refresh: true` requires the `X-API-Key` header matching the backend's `ADMIN_API_KEY`; ordinary searches require no admin key.

The 202 response includes the search `id`, initial progress, source states, offers and result/event links. Follow those relative links on the **backend origin**. Snapshots also include facets, `totalOffers`, timestamps and coverage information. A search's `completed` state means all sources finished, including sources that failed.

### Filter an existing job

```text
GET /api/v1/searches/{id}?formats=paperback&language=en&minPrice=500&maxPrice=3000&sort=price&availability=in_stock
```

The same query parameters work on the events endpoint. Supported view fields include `formats`, `language`, `minPrice`, `maxPrice`, `storeId`, `sort` and `availability`. A view request with supplied criteria replaces the saved view criteria; repeat fields you want to retain. It does not start a new retailer search.

Canonical formats: `paperback`, `hardcover`, `board_book`, `spiral_bound`, `ebook`, `audiobook`, `box_set`, `other`, `unknown`. Language filters: `en`, `ur`, `other`, `unknown`, `all`. Sort: `relevance`, `price` or `price_desc`. Inclusive price filters compare PKR listings and exclude unknown/non-PKR prices. Invalid values or inverted price bounds return HTTP 400.

| Source state    | Meaning                                                           |
| --------------- | ----------------------------------------------------------------- |
| `pending`       | Queued or still running                                           |
| `matched`       | Matching listings found; the active filters may hide some/all     |
| `no_match`      | Connector completed its supported search with no matching listing |
| `rate_limited`  | Retailer returned a rate limit or is in cooldown                  |
| `robots_denied` | Retrieval was excluded by the source policy                       |
| `timeout`       | Network timeout or connector budget exhausted                     |
| `unsupported`   | Unsupported markup/search, partial discovery, or access challenge |
| `error`         | Another source/network/processing failure                         |

SSE events are `snapshot`, `complete`, `expired`, `unavailable` and `reconnect`. Snapshots contain the current full view, so clients do not need event replay to recover. HTTP 404 can mean an expired/missing job; HTTP 429 is an API rate limit, distinct from a retailer-level `rate_limited` source state.

## Data and caching

| Storage                           | Contents                                                                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Redis                             | BullMQ tasks, active search state, per-source results, source/robots/sitemap caches, locks, cooldowns, rate limits and worker heartbeat |
| `pakistanbooks.schema_migrations` | Applied migration versions                                                                                                              |
| `pakistanbooks.stores`            | Source registry mirrored during startup                                                                                                 |
| `pakistanbooks.listings`          | Latest observed listing metadata, prices, availability evidence and retailer URL                                                        |
| `pakistanbooks.source_checks`     | Per-search/source outcome, timing, count and check time                                                                                 |

PostgreSQL is a record of observations, not a full bookstore catalogue or an automatic fallback search engine. The current app does not offer exhaustive price history. Cached responses retain their original timestamp; errors are not converted into no-match cache entries. Completed/failed queue tasks have bounded retention, and job state expires according to its TTL.

## Testing and diagnostics

Run backend checks from `backend/`:

```sh
npm test
npm run typecheck
npm run build
npm run smoke
```

Run frontend checks from `frontend/`:

```sh
npm test
npm run test:deployment
npm run build
npm run test:e2e
```

Backend tests use synthetic storefront pages and fake source runners. The smoke test starts the compiled server in isolated local mode. Browser tests use mocked API responses at desktop, tablet and mobile sizes; the Playwright configuration uses installed Google Chrome. See [frontend test setup](frontend/README.md) if using Playwright Chromium instead. Automated tests do not certify current retailer accessibility from a hosting region.

With real backend credentials configured, run these from `backend/`:

```sh
npm run check:connections
npm run check:infrastructure
```

The connection check reports dependency connectivity without printing credentials. The infrastructure check exercises configured database/queue/state operations with temporary verification data. These commands contact your actual providers; they are not offline tests.

For explicit live retailer checks:

```sh
npm run audit:sources -- "Atomic Habits" --quick
npm run audit:sources -- "Atomic Habits" --stores=readings,liberty,superbooks,bookcorner
npm run audit:store -- bookcorner "Atomic Habits"
```

Live audits send real retailer requests and save reports under ignored backend `artifacts/`. Use them deliberately and respect source cooldowns. The quick mode disables retry waits and uses a shorter per-source budget for diagnosis.

## Deploy on Render and Vercel

Follow **[DEPLOYMENT.md](DEPLOYMENT.md)** for the full dashboard steps, environment variables and hosted verification.

| Setting            | Render backend                                                                                | Vercel frontend                                              |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Root Directory     | `backend`                                                                                     | `frontend`                                                   |
| Runtime/framework  | Node.js 22                                                                                    | Vite, Node.js 22                                             |
| Install/build      | `npm ci --include=dev && npm run build && npm prune --omit=dev`                               | Install `npm ci --include=dev`; build `npm run build:vercel` |
| Start/output       | `npm run start:render`                                                                        | Output `dist`                                                |
| Health             | `/health/ready`                                                                               | Check routes and API calls in the browser                    |
| Main configuration | Private DB/Redis values, `SERVICE_ROLE=standalone`, production flags and exact `CORS_ORIGINS` | Public `VITE_API_BASE_URL` pointing to Render                |

The Render startup command migrates `pakistanbooks` before starting the API/worker; a migration failure prevents startup. Its Free blueprint uses conservative concurrency/pool settings and a production-specific Redis prefix. The frontend calls Render directly over HTTPS, including SSE; its Vercel SPA fallback supports deep links and page reloads.

Use actual host URLs shown by the dashboards. Add the stable Vercel origin to Render's CORS allowlist and restart/redeploy the backend. Preview/custom domains need their own exact entries. Store API/database/Redis/admin credentials only on Render; a frontend environment change needs a new Vercel build.

Free hosting has sleep, resource and usage limits; do not assume an always-on scraper. The deployment guide includes provider links and plan considerations. Recheck source behavior from Render after deployment. For split API/worker services or optional container packaging, see the [backend deployment documentation](backend/README.md#deployment).

## Troubleshooting

| Symptom                                       | Check                                                                                                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root `npm run dev` fails                      | Run the command inside `backend` or `frontend`; they are separate npm applications.                                                                  |
| Backend will not start                        | Validate environment variables, dependency connections, migration permissions and the `pakistanbooks` schema.                                        |
| Vite `/api/v1/stores` reports `ECONNREFUSED` | Keep the backend running with `npm run dev` inside `backend`, and verify `http://127.0.0.1:4000/health/ready`. The local proxy targets that host on port 4000. Once ready, click **Retry bookstores** in the picker. |
| Supabase connection fails on a hosted network | Verify the session-pooler URI, URL-encoded password, network access and CA configuration. Keep TLS verification enabled.                             |
| Redis cannot connect                          | Use the native TCP endpoint and matching TLS settings; check provider access rules. A database display name is not a connection URL.                 |
| BullMQ jobs are not processed                 | Check `SERVICE_ROLE`, worker health, matching Redis prefixes and `noeviction`. An API-only deployment needs a separate worker.                       |
| Browser reports CORS errors                   | Add the exact Vercel origin to Render's `CORS_ORIGINS`, without a trailing slash, then restart/redeploy.                                             |
| API requests receive Vercel HTML              | Check `VITE_API_BASE_URL`; rebuild the frontend with the Render origin. The local Vite proxy is absent in production.                                |
| Vercel build rejects the environment          | Read the reported API-origin or credential error. Use the latest guard: normal/new platform metadata must not be blocked by a stale allowlist.       |
| First hosted request is slow                  | Check whether the Render Free service is waking after inactivity.                                                                                    |
| Some sources fail or return no cards          | Inspect individual source states and active filters. A retailer failure, unknown stock, filtered match and explicit no-match are different outcomes. |
| Streaming closes                              | The SSE stream has a three-minute deadline; the frontend falls back to polling. Check proxy behavior and API limits if updates stop.                 |
| New version still seems broken                | Verify the deployed commit, build-time API origin and service logs. Avoid publishing full environment dumps.                                         |

## Extending the project

1. Review the retailer's public retrieval routes, restrictions, robots policy and actual stock/edition evidence.
2. Add a source definition in [stores.ts](backend/src/stores.ts), using an existing connector only if its storefront format fits. Keep unvalidated sources optional and label them accurately.
3. Add or extend the connector/parsing logic using code-defined public origins and the shared HTTP layer. Do not accept arbitrary user-supplied fetch URLs.
4. Add deterministic fixtures/tests for matching, no-match, unavailable stock, variants, prices, malformed responses and access failures.
5. Run a bounded live audit, update [SOURCE_COVERAGE.md](backend/SOURCE_COVERAGE.md), and review observed results before enabling the store by default.

Keep frontend-related files in `frontend/` and backend-related files in `backend/`. Preserve the local `compat/domutils` package during builds; the backend lockfile depends on it. Before sharing changes, run relevant checks and review the diff for private values. No repository license is currently supplied; do not assume an open-source license from public repository access alone.

## Limitations

- Searches inspect bounded results/candidates, not every product in every catalogue. A broad title or author query can miss relevant editions.
- Store markup, public endpoints, robots rules and cloud-IP access can change. Some optional connectors are experimental or currently blocked.
- No authenticated retailer sessions, CAPTCHA bypass, proxy rotation, carts or checkout automation are implemented.
- Stock, format, ISBN, cover and price evidence can be missing. An ISBN alone does not establish binding, and one variant's stock is never assumed to apply to another.
- Language/transliteration and title matching are conservative. Missing metadata can reduce filter coverage.
- Observed prices may be list prices or ranges and exclude shipping/final checkout changes. Confirm purchases on the retailer's page.
- PostgreSQL observations do not replace the live job/cache state. Redis/memory TTLs, provider persistence, restarts and hosting sleep affect search continuity.

For implementation details, use the [backend guide](backend/README.md), [frontend guide](frontend/README.md), [source coverage report](backend/SOURCE_COVERAGE.md), and [deployment guide](DEPLOYMENT.md).
