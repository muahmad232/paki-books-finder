# KitabKhoj frontend

React + TypeScript + Vite, styled around the Reading Room concept: warm paper, forest green, brass details, locally served fonts and an original Lahore-inspired SVG window. All frontend code, configuration and tests live in this folder.

## Local development

Use Node.js 22.14 or newer. From this directory:

```sh
npm ci
npm run dev
```

Open http://localhost:5173. Run the existing Express backend separately on port 4000; the Vite development server proxies `/api` there. Database and Redis credentials stay in `backend/.env`. The frontend does not need Supabase, Redis or admin keys.

The local proxy targets `http://127.0.0.1:4000` explicitly. Keep both dev servers running. A Vite `ECONNREFUSED` error for `/api/v1/stores` means the API is not accepting connections at that address; check `http://127.0.0.1:4000/health/ready` and the backend terminal. Once the API is ready, use **Retry bookstores** in the picker without reloading the page. Failed or stalled requests show an error instead of loading forever (15-second timeout).

## Pages and behaviour

- `/`: landing page introducing KitabKhoj, with reading suggestions and links into search.
- `/find`: reading room, title/author/ISBN search, bookstore selection before the first search, and suggested search links that preserve the selection. Applying or cancelling the picker here does not start a search.
- `/search?q=...`: shareable search, live SSE results, 5-second polling fallback, source selection, stock/format/store filters and PKR price sorting.
- `/multi-book`: **Find multiple books**, a 2–20-book list editor with bookstore selection. Submits every title in one `POST /api/v1/batches`, with one combined SSE stream and polling fallback. The backend incrementally feeds a bounded source queue; no frontend two-book gate remains. Results intersect by store and assign distinct product links per book. Complete in-stock groups rank first; other complete listings have explicit stock badges. Partial matches and failed checks are separate. Cancel stops browser requests/updates and preserves received results, but accepted shared backend work can finish. Draft edits apply only to the next submission. No combined cart or automatic purchase is created.
- `/bookstores`: directory loaded from the API, with searchable/default/experimental states.
- `/how-it-works`: search explanation and FAQs.
- Unknown routes show a recovery page.

Listings are never fabricated. Missing covers get a typographic fallback. Missing prices and unconfirmed stock are labelled. The frontend shows all returned stock statuses by default, with explicit stock badges; users can opt into **In stock only**, and explicit `availability=in_stock` links retain that filter. A visible found/shown summary explains when filters hide results and offers **Show all found listings** without opening the source note. Unreachable stores are shown separately from no-match searches. Retailer links open their original pages. No accounts or checkout are needed.

Readings is enabled through its public storefront catalogue. Returned PKR list prices are labelled **List price**, and variable listing ranges are labelled **From**. Showing a listing never means its unknown stock has been confirmed. Faster sources can populate the page while slower ones retry; the client watches for up to 20 minutes for a large queued selection.

**Cancel search** aborts this browser's pending creation request, closes its event stream and clears polling timers while preserving received results. A late response cannot restart the page's updates. **Start search** allows the same query to be submitted again. This is client-side cancellation, not deletion/cancellation of a shared backend job: work already accepted by the API may still finish for other clients or populate the cache. An explicit filter change after cancellation may request a single updated view, but does not restart polling or retailer searches.

## Result filters

The result controls include Paperback, Hardcover/Hardback, board books, spiral-bound, e-books, audiobooks, box sets, other/unknown formats, language, PKR price bounds and both price sort directions. Format badges appear on cards; missing or ambiguous formats remain explicitly unlisted. A retailer is not assumed to carry every selectable format.

Filter values are stored in the search URL (for example `/search?q=Atomic+Habits&format=hardcover&language=en&minPrice=500&maxPrice=3000`). Search creation sends the criteria to the API. Later changes request filtered views of the same job via SSE or polling; they do not create new store searches. The client also filters immediately while the server view updates. Reloading and sharing the URL preserves the controls. Apply price validates the range before making a request; Clear filters resets it.

## Verification

```sh
npm test
npm run build
npm run test:e2e
```

Browser tests use deterministic mock API responses; they exercise real frontend requests, streaming, polling fallback, filters, source selection, errors, empty results and navigation at desktop, tablet and mobile sizes. They use locally installed Google Chrome; if unavailable, install Playwright Chromium and remove `channel: 'chrome'` from `playwright.config.ts`. Reports and screenshots are ignored by Git. Mock prices and availability exist only in test fixtures and never in the running site.

## Deployment

For Vercel with the Render backend, use the complete [step-by-step deployment guide](../DEPLOYMENT.md). Set the Vercel Root Directory to `frontend`; `vercel.json` supplies the Vite preset, install command, guarded `npm run build:vercel` build, `dist` output and SPA rewrites. The guarded build requires a public HTTPS `VITE_API_BASE_URL` and checks for common exposed credential names, database/Redis URIs and private keys. Public platform metadata is accepted without a fixed allowlist, including newly introduced Vercel variables. This is a configuration check, not a complete secret scanner: keep all private credentials on Render. Node.js is pinned to major version 22. Run `npm run test:deployment` to check these validation rules. Ordinary local `npm run build` is unchanged.

1. Set the host's project/root directory to `frontend`.
2. Set **VITE_API_BASE_URL** to the deployed Express origin (for example `https://api.your-domain.com`, without `/api` or a trailing slash). It is a public build-time variable. Leave it empty only when a production reverse proxy serves `/api` on the frontend origin. Vite's development proxy is not included in production.
3. Build with `npm ci && npm run build`; publish `dist/`.
4. Add the exact frontend HTTPS origin to the backend's `CORS_ORIGINS` setting (see the backend environment example for the current variable name) and restart it. The API and worker must be available, with their existing migrations applied.
5. The host must serve `index.html` for application routes. Included `vercel.json` and `netlify.toml` provide SPA routing for those hosts. Other hosts need an equivalent fallback.
6. Ensure the API reverse proxy permits server-sent events without buffering. If streaming is unavailable, the frontend falls back to polling.

For a local production-build check: `npm run preview`. It serves the built files and does not proxy the API: build with an explicit API origin first, or use a reverse proxy.

All `VITE_*` values are bundled into public JavaScript. Never add backend secrets. `.env.example` documents the only frontend setting. No secrets, build output or browser reports should be committed.
