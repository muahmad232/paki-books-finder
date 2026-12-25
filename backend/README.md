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
- Per-retailer request locks, pacing and 429 cooldowns.

Every source task has one attempt. A retailer 429 is a visible `rate_limited` result, not an aggressive retry loop. Its `Retry-After` cooldown is preserved. No proxy rotation, CAPTCHA bypass or stealth browser code is included.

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

`storeIds` is optional and defaults to seven configured sources. Override defaults with `DEFAULT_STORE_IDS`. All supplied IDs must exist and be enabled; at most 24 sources can be selected. `availability: "all"` includes out-of-stock, preorder and unknown listings. The default returns only explicit in-stock offers. `refresh: true` requires the `X-API-Key` header matching `ADMIN_API_KEY`; leave the key empty to disable forced refresh. Pending source tasks are capped by `MAX_PENDING_TASKS`.

The response contains `id`, `query`, `state`, `progress`, `sources`, `offers`, and (on creation) `links.results` / `links.events`. Every offer has retailer identity, title, author when supplied, exact purchase URL, variant-specific fields where exposed, price/currency, edition metadata, stock evidence and its actual check time. Cached timestamps are not rewritten to pretend a live check occurred.

Source states: `pending`, `matched`, `no_match`, `rate_limited`, `robots_denied`, `timeout`, `unsupported`, `error`. A completed search may include failed sources. **Never turn failed sources into "book not available".** A `matched` source can have zero visible cards in in-stock mode if all matching editions are sold out.

SSE events: `snapshot`, `complete`, `expired`, `unavailable`, `reconnect`. Each snapshot is complete, so reconnecting needs no fragile event replay. The stream closes on completion or after three minutes; reconnect or poll. Set the frontend to handle partial source coverage. Browser EventSource does not need an admin key for ordinary searches.

## Source coverage and limitations

26 source entries are registered in [`src/stores.ts`](src/stores.ts): 24 enabled candidates and two disabled restricted sources. **Registration is not validation.**

- **Book Corner:** initially verified live with positive/negative title queries, available/sold-out product pages, and English/Urdu editions. Not load-tested.
- **Liberty:** structured product price/stock verified; initial search checks hit HTTP 429.
- **SuperBooks / Books Turner:** Shopify storefront confirmed; rate limits prevented end-to-end validation.
- **Latest backend live checks:** Book Corner returned Atomic Habits with author, PKR 1,199.00, paperback, a cover URL and explicit available status in about 6.3 seconds. Sang-e-meel returned one explicit no-match and a later 429. Ferozsons, Vanguard and Kitab Show returned 429. Paramount and Gufhtugu search routes were denied by their current robots rules. These are observations from one environment, not permanent site classifications. Paramount is therefore not selected by default.
- **Other enabled sources:** experimental Shopify search or public GET-form discovery with JSON-LD/scoped HTML product parsing. Some will legitimately return `unsupported`, `robots_denied` or rate-limit errors.
- **Readings:** disabled because its published robots policy disallows search and initial HTML lacked useful stock data.
- **Darussalam:** disabled because its published terms restrict commercial/third-party use without permission.
- Daraz and an unidentified “Bookchery” are not advertised as connectors.

Public HTML is retrieved with a named user agent. Robots policies are checked and cached; unavailable robots files (except explicit 404/410) fail the check rather than assuming permission. All fetches stay on the source's configured origin; redirects to a changed domain require reviewing the registry. Search forms must be GET forms; no arbitrary URLs from clients are fetched. HTML response sizes, request time and candidate counts are bounded.

No browser automation is bundled: these HTTP connectors do not pretend to support JavaScript-only or access-challenged pages. A browser worker can be added for a genuinely necessary, allowed source later; it must not be a rate-limit workaround.

Searches are **bounded first-page discovery**, not exhaustive catalogue searches. Default: three candidate product pages per store. Title/author tokens and validated ISBNs are used conservatively; ISBN-10 converts to ISBN-13. Missing ISBNs, alternate spellings, variant metadata and Urdu transliteration remain imperfect. Unknown stock stays unknown. Never merge editions purely on title. Edition fields are retained on each offer instead of creating an incorrect canonical match.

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

[`render.yaml`](render.yaml) includes a single-service blueprint with a migration pre-deploy step. For a repository containing this folder, select blueprint path `backend/render.yaml`; its `rootDir` is `backend`. If this folder becomes the repository root, remove/change `rootDir`. Review provider plan pricing before deploying.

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
- Run migrations as a release step, not separately on every replica startup.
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
