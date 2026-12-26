# Store coverage and connector audit

These are live observations from this workspace, not guarantees for every query, network or future date. A store returning no match for one title is different from a store we could not check. The audit used **Atomic Habits**, with additional ISBN/negative queries for Readings and store-relevant queries where noted. Registry and default selection live in `src/stores.ts`.

## What changed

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
