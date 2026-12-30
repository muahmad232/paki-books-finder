# Deploy KitabKhoj: Render backend + Vercel frontend

Use the same GitHub repository for both projects. Render's root directory is `backend`; Vercel's root directory is `frontend`. No AWS services are needed. This guide assumes one Render Node web service running the API and BullMQ worker together, plus your existing Supabase and native TCP Redis services.

## 1. Publish the deployment files

Commit and push these changes to the branch you will select on both hosts. Until pushed, the dashboards cannot use them. Suggested commit message: `chore(deploy): prepare Render backend and Vercel frontend`.

Keep `backend/.env` and `frontend/.env*` private. Enter backend credentials in Render's Environment settings. The only frontend variable is the public API origin. Do not upload `.env` as a repository file.

## 2. Create the Render backend

1. Open https://dashboard.render.com, sign in with GitHub, and choose **New > Web Service**.
2. Connect `muahmad232/paki-books-finder` and select the branch containing these changes.
3. Enter these settings:

| Setting | Value |
| --- | --- |
| Name | Any available name, for example `kitabkhoj-api` |
| Language/runtime | Node (select explicitly if Render detects the Dockerfile) |
| Root Directory | `backend` |
| Region | Prefer a region near your Supabase/Redis services and users |
| Build Command | `npm ci --include=dev && npm run build && npm prune --omit=dev` |
| Start Command | `npm run start:render` |
| Instance Type | Free, for a hobby/demo deployment |
| Health Check Path | `/health/ready` under Advanced/Settings |

4. Add the following environment variables. Values in this table are settings, not credentials. Enter them without wrapping quotation marks in the dashboard.

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22` |
| `HOST` | `0.0.0.0` |
| `SERVICE_ROLE` | `standalone` |
| `REQUIRE_DATABASE` | `true` |
| `REQUIRE_REDIS` | `true` |
| `DATABASE_SSL` | `true` |
| `DATABASE_POOL_MAX` | `2` |
| `STORE_CONCURRENCY` | `2` |
| `MAX_PENDING_TASKS` | `120` |
| `MAX_PENDING_BATCHES` | `4` |
| `NODE_OPTIONS` | `--max-old-space-size=256` |
| `MEMORY_SOFT_LIMIT_MB` | `384` |
| `HEAP_SOFT_LIMIT_MB` | `192` |
| `HTTP_MAX_BYTES` | `1000000` |
| `HTTP_MAX_MARKUP_TAGS` | `20000` |
| `MAX_LIVE_STREAMS` | `8` |
| `REDIS_PREFIX` | `kitabkhoj-production` |
| `TRUST_PROXY` | `1` for a direct Render service, with no additional proxy in front |
| `CORS_ORIGINS` | Initially `http://localhost:5173`; replace with the actual Vercel HTTPS origin in step 4 |

Do not set `PORT`: Render supplies it and the server reads it. `TRUST_PROXY=1` trusts only the immediate ingress hop; do not set it to `true`. If adding another proxy or observing all clients share a rate limit, verify the actual ingress chain before changing the count.

5. Add these private/provider-specific values in the same Render Environment section:

| Variable | Where the value comes from |
| --- | --- |
| `DATABASE_URL` | Supabase project > Connect > **Session pooler** PostgreSQL URI. Replace the password and URL-encode its special characters. Use the session pooler's displayed host/port; do not use an API URL, anon key, or transaction pooler URI. |
| `REDIS_URL` | Existing Redis provider's native TCP connection URI, including username/password/port. Use `rediss://` only with a TLS-enabled endpoint. A REST URL will not work with BullMQ. |
| `CRAWLER_USER_AGENT` | For example `KitabKhoj/1.0 (+mailto:YOUR_REAL_CONTACT_EMAIL)`. One monitored contact email is sufficient; no mailbox password is used. |
| `ADMIN_API_KEY` | A new random value of at least 32 bytes, used only for protected diagnostics/forced refresh. Generate locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep it on Render only. |

The Redis display name `database-MY3KT1F6` is not a URL/database path. Use logical database 0, configure `noeviction`, and allow your Render service's outbound addresses if the provider restricts access. Use a production-specific Redis prefix so local workers do not consume deployed tasks. Keep the bundled Supabase CA default: do not copy a Windows `DATABASE_SSL_CA_FILE` path into Render.

The current local connection check reports Redis TLS disabled, although authentication/read-write checks pass and eviction is already `noeviction`. Before a public deployment, enable TLS for this database in Redis Cloud's security settings and use the TLS endpoint/URI supplied by Redis Cloud in Render. Changing `redis://` to `rediss://` alone does not enable server-side TLS. Recheck locally with `npm run check:connections` after updating your private `.env` if you also change the local endpoint.

6. Click **Deploy Web Service**. The build installs the local `compat/domutils` package, compiles TypeScript, and prunes development dependencies. Startup runs the idempotent, advisory-locked migration, then starts the API and worker. The migration touches only `pakistanbooks`; its database user needs the required schema/table privileges. A migration failure prevents the server from starting. No paid-only pre-deploy command is required.
7. Copy the actual HTTPS `onrender.com` URL from Render. Open `/health/ready` on that URL: expect HTTP 200, `status: ready`, database/Redis `configured`, and role `standalone`. Also check `/api/v1/stores` returns JSON.

If using a Blueprint instead of the manual Web Service flow, select `backend/render.yaml` as the Blueprint path. It contains equivalent Free settings and prompts for private variables. Creating a manual Web Service does not automatically import the YAML settings: enter the table above yourself.

## 3. Create the Vercel frontend

1. Open https://vercel.com/new, sign in with GitHub, and import the same repository and deployment branch.
2. Set **Root Directory** to `frontend`. Keep access to files outside that directory disabled; the frontend builds independently.
3. Select the **Vite** framework preset. Use Node.js **22.x** (also constrained by `frontend/package.json`). `frontend/vercel.json` supplies these settings:

| Setting | Value |
| --- | --- |
| Install Command | `npm ci --include=dev` |
| Build Command | `npm run build:vercel` |
| Output Directory | `dist` |

4. Add **`VITE_API_BASE_URL`** with the exact Render HTTPS origin copied earlier, for example `https://YOUR-ACTUAL-SERVICE.onrender.com`. Do not append `/api`, a query string or credentials. Set it for Production and, if you want previews to use this backend, Preview too. No Supabase/Redis/admin variables belong on Vercel.
5. Click **Deploy**. The deployment build fails clearly if the API origin is missing/invalid or unexpected `VITE_*` variables could expose credentials. The existing SPA rewrite supports direct visits/reloads on `/find`, `/search`, `/bookstores` and `/how-it-works` while preserving assets.
6. Copy the actual stable Vercel production origin shown in the project's Domains section. Do not guess it from the project name.

The browser calls Render directly using HTTPS. Vercel does not run or proxy the scraper, SSE stream or BullMQ worker. Vite's localhost API proxy is development-only.

## 4. Connect the two deployments

1. In Render > your service > Environment, replace `CORS_ORIGINS` with the exact stable Vercel origin, for example `https://YOUR-ACTUAL-PROJECT.vercel.app`. No trailing slash or path. Save and redeploy/restart the service.
2. To allow additional custom domains or specific preview deployments, append exact origins separated by commas, e.g. `https://production-host,https://specific-preview-host`. Do not use `*` or `https://*.vercel.app`; wildcard origins are not supported by the app's allowlist. Every new preview hostname needs its own entry. Previews share production data/queues if you point them at the production backend.
3. If changing `VITE_API_BASE_URL` later, change it in Vercel > Project > Settings > Environment Variables and **redeploy**: it is compiled into JavaScript at build time. Backend CORS changes alone do not require a frontend rebuild.

## 5. Verify the public site

1. Visit the Vercel home page, open `/find`, and search for a title such as `Atomic Habits`.
2. Confirm source progress and results appear. Test Readings and Book Corner individually; hosting IPs can receive different retailer responses than your local network.
3. Change paperback/hardcover, price and language filters, and open a retailer link.
4. Reload `/search?q=Atomic+Habits` directly; it should load the app rather than return 404. Check the bookstore directory and a mobile viewport.
5. In browser DevTools > Network, verify requests go to the Render origin, search creation returns 202, and the events request uses `text/event-stream`. If streaming disconnects, polling should continue. A CORS error usually means an origin mismatch in Render; a Vercel HTML response to an API request usually means an incorrect API origin in the frontend build.
6. Check Render logs for migration/startup success, failed dependency connections, memory restarts and rate-limit errors. Do not publish credentials or full environment dumps when sharing logs.

The repository tests use synthetic retailer pages and mock browser responses. The steps above must still be run on the real hosted URLs; local tests cannot certify retailer access from Render.

## Free hosting limits

Render Free sleeps after 15 minutes without inbound activity and may take about a minute to wake. The first search/catalogue request can be slow. Workers run only while the service is awake, and Render may restart it; Redis retains job state subject to its provider's persistence and TTLs. A Free service is suitable for a demo/hobby project, not guaranteed always-on search. Scraping and external DB/cache traffic can hit Render's service-initiated traffic limits. Watch workspace hours, bandwidth/build limits and billing settings; selecting Free does not make every possible overage free.

Vercel Hobby is restricted to personal/non-commercial use. If this becomes a commercial service, choose an eligible plan. Existing Supabase/Redis providers have their own limits and costs.

Official references: [Render Express deployment](https://render.com/docs/deploy-node-express-app), [Render deploy commands](https://render.com/docs/deploys), [Render Free limits](https://render.com/docs/free), [Vercel frontend deployment](https://vercel.com/docs/frameworks/frontend), [Vercel environment variables](https://vercel.com/docs/environment-variables/managing-environment-variables), [Vercel Hobby terms](https://vercel.com/legal/terms).
