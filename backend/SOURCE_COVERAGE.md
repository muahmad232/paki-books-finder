# Store coverage and connector audit

These are live observations from this workspace, not guarantees for every query, network or future date. A store returning no match for one title is different from a store we could not check. The audit used **Atomic Habits**, with additional ISBN/negative queries for Readings and store-relevant queries where noted. Registry and default selection live in `src/stores.ts`.

## Directory cleanup and recovery audit — 30 December 2026 (PKT)

Current state: **30 public/searchable sources, 17 defaults**. The internal registry retains 36 rows, including six disabled records for history and possible revalidation. No historical observations or database tables were deleted.

| Decision | Sources | Evidence |
| --- | --- | --- |
| Remove from public directory, picker and search | Ferozsons, Paramount Books, Books Villa | Normal searches or sitemap product verification still returned HTTP 429; newly tested allowed collection pages also returned 429. These are suspended, not declared permanently offline. |
| Remove from public directory, picker and search | Saeed Book Bank | Both official www and apex HTTPS hostnames fail with expired certificates. |
| Hide unavailable/restricted source | Darussalam | Already disabled by the recorded source restriction; it is no longer advertised as a directory option. |
| Keep retired | Kitab Markaz (.com) | No longer a bookstore; remains excluded. |
| Recover/improve | Sang-e-meel | Normal Raja Gidh search works. A standalone allowed product JSON request exposed price 1200 PKR, available variant and ISBN. The new adapter parses this data directly; integrated fast audit enrichment can still be rate-limited, in which case the priced search card remains unconfirmed. |
| Keep | Online Bookshop.Pk | Its ordinary Atomic Habits search returned a valid explicit no-match, despite collection-page rate limits. No-match does not mean unreachable. Positive stock extraction remains unverified. |
| Keep | Kitab Markaz (.shop) | Ordinary Atomic Habits search returned a priced listing with unknown stock. Collection/product JSON rate limits are not bypassed or treated as proof that search is unreachable. |
| Keep | CSS Point | Pakistan Affairs returned matching priced listings with explicit out-of-stock status. |
| Add, optional | Ilmi Book House | Active Lahore retailer at www.ilmibookhouse.com. MDCAT search returned priced matching cards. Search-card-only retrieval avoids intermittently rate-limited product HTML/JSON; unknown stock stays unknown. No affiliation with the closed Ilmi Kitab Khana publisher storefront is assumed. |

The new Sang-e-meel path uses [Shopify's public Ajax Product API](https://shopify.dev/docs/api/ajax/reference/product), not a private/Admin API or owner-issued key. Variant prices are converted from subunits, ISBNs are validated, response identity must match the requested book, and product-level availability is never substituted for missing variant stock. A 429 does not trigger a switch to another endpoint. The primary retrieval strategy is selected in the registry before requests are made.

KitaabMart's official apex/www hostname alternatives still fail TLS negotiation and were not added. The similarly named `kitabmart.com` is a different business and was not silently substituted. Ilmi Kitab Khana's website still points to WhatsApp ordering rather than an automatable catalogue; the newly added Ilmi Book House is a separately identified live retailer.

Raw checks are ignored under `artifacts/source-pruning/`. Checks use isolated memory state and do not write to production Redis or PostgreSQL. Backend startup will sync disabled/new store definitions in the existing schema. No new migration is needed. Remove suspended IDs from explicit `DEFAULT_STORE_IDS` overrides; normal registry defaults already exclude them. Results-cache keys were advanced to avoid masking improved stock observations with old unconfirmed results.

## Previous source expansion audit — 30 December 2026 (PKT)

The registry now contains 35 entries: 33 enabled, one restricted and one retired. The public directory exposes 34 entries, with 18 default sources. Seven new direct-search sources are selected by default; the two new sitemap sources remain optional. Existing `DEFAULT_STORE_IDS` overrides are preserved.

This audit invoked the actual `searchStore` connectors through the shared HTTP/robots/pacing layer, using isolated memory state (no database writes or shared Redis). Source-relevant positive queries were used, not just one bestseller across specialist catalogues. The first pass checked 19 sources; a focused recheck verified the streamed-HTML and sitemap-title corrections. Sixteen sources returned matching listings; three returned rate limits. These are bounded local-network observations, not deployed-host or sustained-access guarantees.

| Source | Observed query and result | Retrieval |
| --- | --- | --- |
| KitabX — new, default | Intelligent Investor: matched, PKR price and reported in-stock | Storefront suggestion JSON |
| Booktopia — new, default | Namal: matched, selling price and explicit low-stock status | Storefront search JSON; supplier price excluded |
| StudentStore — new, default | Atomic Habits: matched, sale price and variant-bound stock | Scoped Shopify HDT cards; no detail request needed |
| Citi Books — new, default | Atomic Habits: matched, price and stock | WooCommerce cards |
| Linkshop — new, default | Raja Gidh: matched, price, ISBN and stock | OpenCart search and detail |
| Maktaba-e-Danyal — new, default | Tamasha: matched, sale price, ISBN, paperback and stock | OpenCart product_id links and detail rows |
| Jumhoori Publications — new, default | Bhutto: matching books, prices and stock | WooCommerce cards |
| Unique Books House — new, optional | Maharaja Porus: matched, author, ISBN, price and stock | Sitemap and structured book/product page |
| Kitabistan — new, optional | Namaloom Taqat: matched, price and stock | Product sitemap and structured page |
| Bookberry | Atomic Habits: matched, PKR price and stock | Webx nested URLs and product JSON-LD |
| Gufhtugu | A History of Silicon Valley: matched, price and **out of stock** | Advertised sitemap_index.xml and product shard |
| Kitabain | Atomic Habits: matching seller listings with prices, author/ISBN where supplied; stock unknown | Dedicated search_books route and booksdetail pages |
| Faisal Kitab Ghar | English Picture Book: matching curriculum books with price and stock | Streamed server-rendered search and product pages |
| Daastan | Dust: separate e-book and paperback prices/stock at the same URL | Read-only POST search and structured editions |
| Oxford Pakistan | Oxford International Primary English Book 1: matching listing, recommended retail price and stock | Allowed category cards and product page |
| Kitab Show | English for Undergraduates: matched with price and stock | Shopify cards |
| Ferozsons | Atomic Habits: HTTP 429 in the connector audit | Cooldown retained; not claimed as successful |
| Paramount | Nancy Drew: sitemap discovery succeeded, product access HTTP 429 | Bounded sitemap fallback; cooldown retained |
| Books Villa | Raja Gidh: sitemap discovery succeeded, product access HTTP 429 | Bounded sitemap fallback; cooldown retained |

Additional read-only research confirmed proper empty responses from KitabX and Daastan for nonsense queries. Deterministic regression fixtures cover malformed JSON, false/unknown stock, no-match responses, variants, author candidates, numeric editions, nested/off-origin sitemaps, redirected/robots-denied POST requests and disabled-source rejection. Browser tests exercise all nine new API sources in the directory and source chooser. Synthetic checks are not a live uptime claim.

`kitabmarkaz.com` is retired and omitted from the public directory because its content is no longer bookstore-related. It is distinct from the retained `.shop` source. Darussalam remains restricted. Saeed Book Bank requires retailer-side certificate repair; TLS verification is unchanged. Ilmi's closed online service and the TLS-failing KitaabMart were not added.

Known limits: suggestions, category pages and sitemap shards are bounded; absent author/ISBN metadata can prevent matching. Rates, stock and endpoint shapes can change. All query tokens (including numeric edition tokens) must be evidenced in the parsed title/author or exact ISBN; related search suggestions alone are not matches. Raw audit files are ignored under `artifacts/source-expansion/`.

Restart the backend to load the expanded registry. Startup upserts it in the existing `pakistanbooks` schema; no new migration is needed. Search/sitemap cache versions were advanced so previous negative observations do not mask the connector changes. No production deployment, database migration or credential change was performed.

## Previous audit: listing-first retrieval

Previously, a successful search page was followed by detail requests for several candidates. A single detail failure discarded all results. Many Shopify search pages already contained exact variant stock and prices. The revised connector reads that product-scoped data first, retains successful listings, and treats detail retrieval as optional enrichment.

[Readings' public storefront](https://readings.com.pk/) loads catalogue JSON from `https://htk3x7p5jf.ap-south-1.awsapprunner.com`. Its published frontend includes the GET `/api/search?keyword=...` request. The connector uses that unauthenticated, read-only catalogue endpoint and checks the data origin's robots policy. It does not fetch the web `/search` route, use a user session, scrape accounts, or need an owner-issued API key. The undocumented storefront endpoint may change; malformed responses fail visibly. Book links always lead to the original Readings `/book/{id}` page.

Readings' `PAK_PRICE` is a PKR list price, while `PRICE` can be a foreign cover price. Cards label the former **List price** and leave final discounts to the store. Stock uses `availabilityStatus`, not a guess from a numeric quantity.

## Observed results

An end-to-end search through the frontend proxy, Express API, Redis/BullMQ queue and SSE returned **15 listings from nine stores**. Eight stores returned at least one explicitly in-stock listing; Vanguard's stock remained unconfirmed. All eleven selected stores finished: nine matched, Sang-e-meel explicitly returned no match for this title, and Ferozsons remained rate-limited. This validates the full application path, beyond isolated connector tests.

| Store | Observed result | Approach / limitation |
| --- | --- | --- |
| Book Corner | Matching in-stock listing in the full API verification | Public search and product HTML |
| Readings | Matching in-stock listings; exact ISBN query also matched | Public storefront catalogue JSON, no API credentials |
| Liberty Books | Matching in-stock listings | Search-card variant JSON, exact price and SKU |
| SuperBooks | Matching in-stock listing | Search card, visible price and variant-bound enabled purchase control |
| Books Turner | Matching in-stock listings, including an Urdu edition | Search-card variant JSON |
| Book Eve | Matching in-stock listing | Scoped WooCommerce card, price range labelled **From** |
| CBPBOOK | Matching in-stock listing | Public GET search and product JSON-LD |
| Bukhari Books | Matching in-stock listing | Public WooCommerce search and product data |
| Vanguard Books | Matching listing; stock unconfirmed | Listing is retained when further verification is unavailable |
| Kitab Markaz (.shop) | Matching listing; stock unconfirmed | Retained public product listing; optional source |
| Sang-e-meel | Raja Gidh listing returned with unconfirmed stock; no match for Atomic Habits | A title-specific outcome, not a connection failure |
| CSS Point | Pakistan Affairs listings returned as out of stock; no match for Atomic Habits | Successful specialist-catalogue search; no invented available status |
| Online Bookshop.Pk | Explicit no match for Atomic Habits | Public search responded |
| Ferozsons | Rate-limited during this audit | Bounded retry and cooldown retained |
| Books Villa | Rate-limited during verification | Search is excluded; public sitemap discovery is bounded |
| Kitab Show | Rate-limited during this audit | Source remains optional |
| Paramount Books | No candidates in bounded sitemap index | Full catalogue not searched; reported as incomplete |
| Gufhtugu | No candidates in bounded sitemap index | Full catalogue not searched; reported as incomplete |
| Daastan | No candidates in bounded sitemap index | Full catalogue not searched; reported as incomplete |
| Faisal Kitab Ghar | No candidates in bounded sitemap index | Full catalogue not searched; reported as incomplete |
| Bookberry | No recognized product entries in inspected sitemap | Public homepage is accessible; dedicated catalogue adapter still needed |
| Kitab Markaz (.com) | HTTP 404 during connector retrieval | Requires source/route revalidation |
| Kitabain | HTTP 404 during connector retrieval | Requires source/route revalidation |
| Saeed Book Bank | Network request failed | Requires availability/legacy-form revalidation |
| Oxford University Press Pakistan | HTTP 404 during fallback retrieval | Search policy and public catalogue routing limit discovery |
| Darussalam | Disabled | Previously reviewed third-party-use restriction |

## Running and operating the connectors

- Restart the backend after upgrading. Startup synchronizes store configuration in the existing `pakistanbooks` schema; no new schema migration is required for these changes.
- Eleven default sources prioritize the faster validated paths. Additional experimental stores can be selected in the UI.
- `PER_STORE_BUDGET_MS=120000`, `HTTP_TIMEOUT_MS=20000` and `SOURCE_RETRY_WAIT_MS=65000` let a task honour a typical 60-second cooldown once. Longer Retry-After values are not ignored or shortened.
- A source timeout or partial sitemap miss does not establish that a book is unavailable. The UI distinguishes those states and lets users include returned listings with unconfirmed stock.
- First-page results and sitemap shards are bounded. This is not an exhaustive search of every store's full catalogue, and blocked/offline sources cannot be guaranteed.
- Re-run `npm run audit:sources -- "Atomic Habits" --quick` or supply `--stores=readings,liberty,...`. Raw audit reports remain in ignored `artifacts/`.
