# Pakistan Books backend

Express + TypeScript backend for **on-demand searches across bookstore websites**. It does not sell books, handle payments, require retailer API keys, or pre-download full catalogues. Results link to the retailer. Stock is a timestamped retailer claim, not a fulfillment guarantee.

## Quick start

Requirements: Node.js 22.14+ (a maintained LTS release is recommended), npm.

```sh
cd backend
npm ci
npm run build
npm start
```

A local ignored `.env` is already provided with empty database/Redis credentials. Before deployment, replace the contact in `CRAWLER_USER_AGENT`. For another machine, copy [`.env.example`](.env.example) to `.env`.

Without credentials the server runs in **single-process memory mode**. Searches work, but jobs/cache disappear on restart and listings are not persisted. `npm run dev` runs the TypeScript watcher; tsx is included because the original local Node 22.14 runtime predates stable built-in TypeScript stripping.

## Add Supabase

1. Create/select a Supabase project. Open **Connect** and obtain the PostgreSQL connection string, not an anon key or service-role API key.
2. Set `DATABASE_URL` in `.env`. A persistent IPv4-only host should use the **session pooler** connection string; direct connection is suitable when the host supports its network requirements. URL-encode special password characters.
3. Keep `DATABASE_SSL=true` for Supabase. The client uses the bundled public Supabase CA and validates both certificate and hostname. A different/custom CA can be supplied with `DATABASE_SSL_CA_FILE`; do not disable TLS verification for production.
4. Run `npm run db:migrate` locally, or `npm run db:migrate:production` after building on the host.
5. Restart the server. When `DATABASE_URL` is set, startup validates connectivity and the schema; migration errors are not silently ignored.

The migration creates the dedicated `pakistanbooks` schema, source registry, latest listings and per-source check records. It is idempotent and protected against simultaneous migration runs. Use a migration-capable role to create the schema, then a runtime role with appropriate schema/table/sequence permissions. No credentials belong in frontend code. This schema is not intended to be exposed through the Supabase browser Data API.

The MVP stores **latest observations**, not an exhaustive price history or full canonical edition catalogue. Failed checks do not overwrite previously persisted listing observations. `CHECK_RETENTION_DAYS` prunes check records during startup; schedule the same cleanup separately for continuously running deployments if needed.

All application SQL is schema-qualified to `pakistanbooks`; the connection search path excludes `public`. Other application schemas in a shared Supabase project are not migrated, renamed or copied.

To verify configured services without printing credentials:

```sh
npm run check:connections
npm run check:infrastructure
```

The first checks PostgreSQL TLS and tables plus Redis authentication, temporary read/write operations, Lua locks and eviction policy. The second runs a synthetic BullMQ-to-PostgreSQL round trip in an isolated Redis prefix and removes its own temporary test records. It does not query retailers. A successful round trip with a non-`noeviction` Redis policy still requires correcting that policy before production.

## Add Redis

Set `REDIS_URL` to the provider's **native TCP** URL (`rediss://` for TLS). An HTTP/REST Redis endpoint is not sufficient for BullMQ. Credentials must be URL-encoded where necessary. Configure persistence and `maxmemory-policy=noeviction`, bound memory and monitor its use. Cached entries expire; finished/failed queue jobs have retention limits.

With Redis configured, the backend automatically uses:

- BullMQ jobs, retry-safe source completion and cross-process result state.
- Shared query/result caches and API rate limits.
- API search submissions (including legacy `GET /api/v1/search`) use `RATE_LIMIT_MAX` per configured window/IP. Catalog, snapshot and SSE reads have a separate bounded allowance of `4 × RATE_LIMIT_MAX`, so multi-book progress does not consume the search-submission budget. Both allowances are Redis-shared when Redis is configured.
- Per-retailer request locks, pacing and 429 cooldowns.

Every queue task has one attempt. Within that task a public request can retry once after the retailer's `Retry-After`, up to `SOURCE_RETRY_WAIT_MS` and the overall `PER_STORE_BUDGET_MS`. Longer cooldowns remain visible as `rate_limited`. No proxy rotation, CAPTCHA bypass or stealth browser code is included.

Do not run multiple independent memory-mode replicas. Use Redis for shared state. Redis is not the durable listing database; PostgreSQL is.

Redis Cloud database display names (such as `database-MY3KT1F6`) do not go into the URL path: use the database's endpoint/credentials and logical DB 0. If the provider rejects `CONFIG SET`, change **Data eviction policy** to **noeviction** in that database's dashboard. This changes queue reliability, not authentication. Enable provider-supported TLS for production and then use its corresponding `rediss://` connection URL; do not simply change the scheme against a non-TLS endpoint.

## API

Default local origin: `http://localhost:4000`. [OpenAPI reference](openapi.yaml) and [REST client examples](requests.http).

| Method | Path | Purpose |
|---|---|---|
| GET | `/health/live` | Process liveness |
| GET | `/health/ready` | Configured dependencies; explicitly reports local memory mode |
| GET | `/api/v1/stores` | Source IDs, enabled/default status and verification notes |
| POST | `/api/v1/searches` | Start or join a search; HTTP 202 |
| GET | `/api/v1/search?q=...&stores=bookcorner,liberty` | Convenience start endpoint |
| GET | `/api/v1/searches/:id` | Poll progressive result snapshot |
| GET | `/api/v1/searches/:id/events` | Server-sent events |

Example request:

```json
{
  "query": "Atomic Habits",
  "storeIds": ["bookcorner", "liberty", "superbooks"],
  "availability": "in_stock"
}
```

`storeIds` is optional and uses the registry's default sources. Override defaults with `DEFAULT_STORE_IDS`. All supplied IDs must exist and be enabled; at most 32 IDs can be submitted. `availability: "all"` includes out-of-stock, preorder and unknown listings. The default returns only explicit in-stock offers. `refresh: true` requires the `X-API-Key` header matching `ADMIN_API_KEY`; leave the key empty to disable forced refresh. Pending source tasks are capped by `MAX_PENDING_TASKS`.

### Whole-list batches and Render memory limits

`POST /api/v1/batches` accepts `{ "queries": ["Atomic Habits", "The Alchemist"], "storeIds": ["bookcorner", "liberty"] }`. Titles/ISBNs must be distinct, 2–20 per batch; store IDs are optional. HTTP 202 returns an ID and a `books` array containing every accepted query, status, and existing single-book snapshot. `GET /api/v1/batches/{id}` returns the combined view; `/api/v1/batches/{id}/events` emits `snapshot`, `complete`, `expired`, `unavailable`, and `reconnect` events. Polling does not create additional searches. Invalid input returns 400; queue pressure returns 503; oversized requests/results return 413.

Batch manifests/cursors are persisted in Redis and resumed by the dispatcher after restart. Each pass enqueues a small round-robin chunk, never more than `MAX_PENDING_TASKS` waiting tasks. Single searches and batch dispatch share a renewable Redis admission lease; the memory fallback uses the same single-process gate. BullMQ global concurrency also enforces `STORE_CONCURRENCY` across workers sharing the queue. Source task IDs are deterministic, so a dispatcher replay does not normally create duplicate queue jobs. `MAX_PENDING_BATCHES=4` limits manifests still awaiting dispatch, and `BATCH_TTL_SECONDS=7200` bounds retention. Already dispatched work may outlive a browser cancellation; expired jobs are skipped instead of crawled.

The Render Free blueprint uses **two source checks**, **120 waiting tasks**, **eight shared SSE slots**, a **256 MiB V8 old-space limit**, **384 MiB RSS / 192 MiB heap soft thresholds**, **1,000,000-byte HTTP bodies**, and **20,000 opening markup tags per page before DOM parsing**. Above either soft threshold new search admissions/views are refused and batch dispatch pauses; uncached source tasks encountered under pressure finish with an explicit error, not a false no-match. Source results are limited to 32 KiB and combined batch JSON to 4,000,000 bytes. Oversized/dense pages and results therefore reduce coverage explicitly rather than consuming unbounded RAM. `/health/ready` reports RSS, heap, thresholds and pressure state. Normal dependency readiness is still reported independently.

Run `npm run build` then `npm run check:batch-memory` for a no-network, controlled regression workload: 20 books × 30 active stores, 600 parses of near-1 MB dense HTML, at most two active checks, and combined snapshot serialization. Three local Windows/Node 22 runs on 2026-12-31 measured peak RSS of **214–244 MiB**, peak heap **128–161 MiB**, with zero pressure failures; the final guarded run measured **214 MiB RSS / 128 MiB heap**. These runs use memory-mode state; production Redis/BullMQ/TLS and real HTML can behave differently. Neither the heap flag nor the soft RSS guard is a hard total-process RAM cap or a guarantee against platform restarts. Verify the deployed Render RSS under representative traffic and re-run this check after parser/dependency changes. Applying these settings to an existing service requires updating its environment and redeploying; editing the blueprint alone does not change a live service.

The response contains `id`, `query`, `state`, `progress`, `sources`, `offers`, and (on creation) `links.results` / `links.events`. Every offer has retailer identity, title, author when supplied, exact purchase URL, variant-specific fields where exposed, price/currency, edition metadata, stock evidence and its actual check time. Cached timestamps are not rewritten to pretend a live check occurred.

Source states: `pending`, `matched`, `no_match`, `rate_limited`, `robots_denied`, `timeout`, `unsupported`, `error`. A completed search may include failed sources. **Never turn failed sources into "book not available".** A `matched` source can have zero visible cards in in-stock mode if all matching editions are sold out.

SSE events: `snapshot`, `complete`, `expired`, `unavailable`, `reconnect`. Each snapshot is complete, so reconnecting needs no fragile event replay. The stream closes on completion or after three minutes; reconnect or poll. Set the frontend to handle partial source coverage. Browser EventSource does not need an admin key for ordinary searches.

## Source coverage and limitations

36 source entries are retained in [`src/stores.ts`](src/stores.ts): 30 enabled sources and six suspended/restricted/retired records kept for history. The public API lists only the 30 active sources; seventeen are selected by default. **Registration is not validation.** [SOURCE_COVERAGE.md](SOURCE_COVERAGE.md) records measured coverage and remaining failures.

- **Readings:** enabled through the unauthenticated public catalogue JSON loaded by its own frontend. The web `/search` route is not fetched. Requests to the separately configured data origin check that origin's robots policy. PKR list prices are explicitly labelled; foreign cover prices and invented discount calculations are never substituted.
- **Shopify stores:** matching search cards are parsed first, including scoped variant JSON, visible prices and variant-bound purchase controls. Confirmed card results do not require a product-page request. This avoids discarding results when a later detail request is rate-limited.
- **Sang-e-meel:** configured to use the documented public Ajax Product JSON for product enrichment, keeping variant-specific stock, ISBN, subunit prices and format separate. Currency comes from the search/card context, not a country-based guess. Robots, cooldowns and response limits still apply; a failed enrichment preserves the original unconfirmed card without endpoint hopping.
- **Ilmi Book House:** optional active Lahore retailer. Search cards provide matching titles and PKR prices; `listingOnly` avoids intermittently rate-limited detail routes. Missing stock remains unknown. This is separate from Ilmi Kitab Khana's closed publisher storefront.
- **WooCommerce and other public GET searches:** scoped result cards, JSON-LD and product HTML extraction. Unconfirmed stock remains unknown.
- **KitabX / Booktopia:** public storefront JSON searches, with explicit per-product stock and customer-facing prices. Bounded nonmatching suggestions are not treated as exhaustive negatives. Booktopia supplier cost and stock thresholds are not used as selling price/quantity.
- **Linkshop / Maktaba-e-Danyal:** OpenCart searches and product pages. Query-string product IDs remain distinct; prices, binding and availability are read from product-scoped fields.
- **Kitabain / Faisal Kitab Ghar:** dedicated search routes and HTML product extraction, including streamed Next.js result containers. Kitabain seller condition is retained without treating a cart link as stock evidence.
- **Daastan:** the sole allowed POST is its observed `/bin/ajax.php` catalogue search with the fixed `action=search`. Robots rules, pacing, cooldowns and byte limits still apply; redirects are not replayed. Separate paperback/e-book offers at one URL retain distinct IDs, formats, prices and stock.
- **Unsupported or robots-excluded search pages:** bounded lookup of allowed public product sitemaps, cached for six hours. Candidate product pages are verified before a listing is returned. A miss in a partial sitemap index is `unsupported`, never an exhaustive `no_match`.
- **Bookberry / Gufhtugu / Unique Books House / Kitabistan:** advertised sitemaps, bounded nested indexes and storefront-specific product paths. Slugs remain searchable even when image titles contain unrelated cover filenames. Oxford uses bounded allowed category/product pages rather than its robots-excluded search.
- **Not listed/searched:** Ferozsons, Paramount and Books Villa are suspended after repeated rate limits on search/product/allowed collection routes. Saeed Book Bank fails certificate validation on both official hostnames. Darussalam remains restricted, and `kitabmarkaz.com` no longer serves bookstore content; `.shop` remains independent. Internal records stay available for history and later revalidation. Remove suspended IDs from explicit `DEFAULT_STORE_IDS` overrides before restarting. No certificate checks or source restrictions are bypassed.

Faster sources are queued before slower/experimental sources, including BullMQ priority jobs. Results stream as stores finish. Default limits are 20 seconds per network request and 120 seconds per store, with one bounded, paced retry. Existing `.env` overrides take precedence; update the non-secret settings from `.env.example` when upgrading. The frontend can keep watching for up to 20 minutes when a large source selection is queued.

Public requests use the configured named user agent. Robots policies, same-origin redirects, response limits and domain pacing remain enforced. The Readings catalogue uses an explicitly configured, code-defined public origin; clients cannot supply arbitrary fetch URLs. No account, cart, checkout or authenticated retailer requests are used. No browser dependency is needed for the implemented connectors.

Searches are **bounded first-page discovery**, not exhaustive catalogue searches. The default is three matching listings or candidate product pages per store. Title/author tokens and validated ISBNs are matched conservatively; ISBN-10 converts to ISBN-13. Missing ISBNs, alternate spellings, variants and Urdu transliteration remain imperfect. Edition fields stay on individual offers. Unknown stock is never advertised as in stock.

Re-run a public-source audit when deploying from a new network:

```sh
npm run audit:sources -- "Atomic Habits" --quick
npm run audit:sources -- "Atomic Habits" --stores=readings,liberty,superbooks,bookcorner
```

`--quick` disables waits/retries and limits each source to 30 seconds for diagnosis. Normal searches use the configured longer budget. Audit results are written to ignored `artifacts/source-audit/latest.json`; credentials are not printed. Provider access and catalogue formats can change.

## Result filters

Book formats are normalized to `paperback`, `hardcover` (including Hardback), `board_book`, `spiral_bound`, `ebook`, `audiobook`, `box_set`, `other` and `unknown`. A format requires a store binding field, structured data, an explicit edition annotation, or a binding-specific product variant. Retailer codes such as Readings' `T` remain unknown. An ISBN alone does not establish binding. Cards can therefore show **Format not listed** even when stock is confirmed.

POST `/api/v1/searches` accepts an optional `filters` object:

```json
{
  "query": "Atomic Habits",
  "availability": "in_stock",
  "filters": {
    "formats": ["hardcover", "paperback"],
    "language": "en",
    "minPrice": 500,
    "maxPrice": 3000,
    "sort": "price"
  }
}
```

For existing jobs, GET `/api/v1/searches/{id}` and `/api/v1/searches/{id}/events` accept `formats=paperback,hardcover`, `language=en|ur|other|unknown|all`, `minPrice`, `maxPrice`, `storeId`, `sort=relevance|price|price_desc` and `availability=in_stock|all`. The convenience `/api/v1/search?q=...` endpoint supports those same filter parameters.

With no view parameters, the job's initial criteria apply. Supplying any view criteria replaces the saved filters for that response; `formats=&availability=all` clears format/price/language limits and returns all collected offers. Filtering a job never re-fetches stores. Source progress and coverage stay unfiltered; `totalOffers` and `facets` describe all collected offers, while `offers` contains only matching listings. Facets update as stores finish.

Price limits are inclusive and compare **PKR only**, excluding missing prices and other currencies. `price` sorts ascending and `price_desc` descending, with unpriced/non-PKR listings last. Invalid enums, negative/non-numeric prices, and inverted bounds return HTTP 400. Returned prices may be list or “from” prices, as indicated by offer metadata.

Product variants with explicit binding labels retain their own price, availability and variant URL. Paperback stock is never copied to an unavailable Hardcover variant. Format extraction improves metadata where evidence exists; it cannot guarantee format coverage across a retailer's entire catalogue. No database migration or new credentials are required.

## Deployment

All backend/deployment files are inside this folder. No services are provisioned and no credentials are included.

### Node host (Render or similar)

Use backend as the service root:

```sh
npm ci --include=dev
npm run build
npm prune --omit=dev
npm run db:migrate:production
npm start
```

Supply production environment secrets: `DATABASE_URL`, `REDIS_URL`, `CORS_ORIGINS` (exact frontend origins), a real `CRAWLER_USER_AGENT`, `NODE_ENV=production`, `REQUIRE_DATABASE=true`, `REQUIRE_REDIS=true`, `SERVICE_ROLE=standalone`. Set `TRUST_PROXY` to the known proxy hop count only when your provider requires it. The process listens on host-provided `PORT` and `0.0.0.0`.

For Render, use `npm run start:render` as the start command. It runs the idempotent, advisory-locked migration before starting the API and worker in one process; migration failure prevents startup. This supports Free services, which have no pre-deploy command. [`render.yaml`](render.yaml) defaults to Free with a small database pool, two store tasks at once and a production-specific Redis prefix. For a repository containing this folder, select blueprint path `backend/render.yaml`; its `rootDir` is `backend`. A manually created Web Service needs its environment settings entered separately. If this folder becomes the repository root, remove/change `rootDir`.

Follow the complete [Render + Vercel deployment guide](../DEPLOYMENT.md) for dashboard settings, secret variables, CORS, free-plan limits and hosted verification. Free services sleep when idle, and retailer access must be checked from the actual Render network.

### Container

```sh
docker build -t pakistan-books-api .
docker run --rm --env-file .env -p 4000:4000 pakistan-books-api
```

Run the migration as a one-off release job using the same image (`node dist/migrate.js`) before starting a database-enabled API. The image excludes `.env`, runs as a non-root user, contains only production dependencies and has an HTTP liveness healthcheck. The backend does not require a browser image.

### Separate API and workers

Set `SERVICE_ROLE=api` and run `npm start` on the web service. Set `SERVICE_ROLE=worker` and run `npm run worker` on the background service. Both require the same `REDIS_URL`, `REDIS_PREFIX`, `DATABASE_URL` and connector configuration. Run migrations once before both start. Queue-backed source tasks survive API restarts; jobs/cache still expire according to TTL. Keep combined database pool sizes within your Supabase limit. Do not scale retailer traffic blindly when adding workers.

An API-only service requires a recent worker heartbeat for readiness; start the worker as well. Worker heartbeat expiry is 45 seconds.

### Operations

- Use `/health/ready` for deployment readiness and `/health/live` for process liveness.
- Monitor source failures, HTTP 429 frequency, Redis memory, queue backlog and database growth.
- Keep credentials in deployment secrets, not Git. `.env` is ignored and excluded from the image.
- On the single-instance Render Free deployment, `start:render` applies the locked migration on startup. For paid multi-instance deployments, prefer a separate migration release step and `npm start` on each replica.
- Set proxy timeouts/buffering appropriately for SSE; polling is always available.
- Run a live audit from the actual deployment region before claiming a retailer is supported.

## Verification and manual live audit

```sh
npm test
npm run typecheck
npm run build
npm run smoke
npm audit
npm run audit:store -- bookcorner "Atomic Habits"
```

Automated tests use deterministic synthetic pages and a fake source runner, not retailer traffic. They check stock/variant attribution, ISBN validation, robots rules, URL boundaries, API validation, progressive results and cache behavior. Live audit explicitly sends retailer requests, respects the same limits and saves a small report under ignored `artifacts/`. One successful sample does not prove production reliability. Database/Redis integration must be checked after your credentials are supplied.

### Parser dependency compatibility

Cheerio's selector dependency still expects predicate re-exports removed in domutils 4. The tiny local [`compat/domutils`](compat/domutils) bridge re-exports the patched upstream domutils 4.1.2 operations and the original domhandler predicates. This avoids downgrading to vulnerable traversal implementations or editing installed packages. The bridge and patched parser overrides are committed alongside the lockfile and covered by the extraction tests. Keep `compat/` in build contexts and review these overrides when upgrading Cheerio.
