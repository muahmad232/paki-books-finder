import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";
import { flushSync } from "react-dom";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  CircleAlert,
  Globe2,
  Heart,
  LibraryBig,
  Menu,
  Search,
  X,
} from "lucide-react";
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useCatalog, useSearch } from "./api";
import {
  availabilityLabels,
  filterOffers,
  priceLabel,
  safeUrl,
  sourceLabels,
} from "./lib";
import { ReadingWindow } from "./ReadingWindow";
import { LandingPage } from "./LandingPage";
import { ResultFilters } from "./ResultFilters";
import { BookstoreChooser } from "./BookstoreChooser";
import { MultiBookPage } from "./MultiBookPage";
import { PageMotion } from "./PageMotion";
import { useSearchSession } from "./SearchSession";
import { readFilters, offerFormat, formatLabels } from "./filters";
import type { Offer } from "./types";

type CatalogState = ReturnType<typeof useCatalog>;
const recommendations = [
  "The Forty Rules of Love",
  "Raja Gidh",
  "Atomic Habits",
  "The Alchemist",
];

function Brand() {
  return (
    <Link to="/" className="brand" aria-label="KitabKhoj home">
      <BookOpen strokeWidth={1.45} />
      <span>
        KitabKhoj<span className="brand-dot">.</span>
      </span>
    </Link>
  );
}
function Header({ searchUrl }: { searchUrl: string }) {
  const [open, setOpen] = useState(false);
  const { pathname, search } = useLocation();
  useEffect(() => {
    setOpen(false);
  }, [pathname, search]);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  return (
    <header className="header">
      <Brand />
      <button
        className="icon-button menu-toggle"
        aria-label={open ? "Close navigation" : "Open navigation"}
        aria-expanded={open}
        aria-controls="main-nav"
        onClick={() => setOpen(!open)}
      >
        {open ? <X /> : <Menu />}
      </button>
      <nav
        id="main-nav"
        aria-label="Main navigation"
        className={open ? "nav is-open" : "nav"}
      >
        <NavLink to="/" end>
          Home
        </NavLink>
        <NavLink
          to={searchUrl}
          end
          className={({ isActive }) =>
            isActive || pathname === "/search" ? "active" : ""
          }
        >
          Find a book
        </NavLink>
        <NavLink to="/multi-book">Find multiple books</NavLink>
        <NavLink to="/bookstores">Bookstores</NavLink>
        <NavLink to="/how-it-works">How it works</NavLink>
      </nav>
      <span className="header-note">
        Made for readers in Pakistan <span className="little-star">✧</span>
      </span>
    </header>
  );
}
function SearchForm({
  initial = "",
  compact = false,
  storeIds = [],
  busy = false,
  cancelled = false,
  onSearch,
  onCancel,
}: {
  initial?: string;
  compact?: boolean;
  storeIds?: string[];
  busy?: boolean;
  cancelled?: boolean;
  onSearch?: (query: string) => void;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const [currentParams] = useSearchParams();
  useEffect(() => {
    setValue(initial);
    setError("");
  }, [initial]);
  function submit(e: FormEvent) {
    e.preventDefault();
    const query = value.trim();
    if (
      query.length < 2 ||
      query.length > 240 ||
      /[\u0000-\u001f\u007f]/.test(query)
    ) {
      setError("Please enter at least 2 characters.");
      return;
    }
    if (onSearch) {
      onSearch(query);
      return;
    }
    const params = new URLSearchParams(currentParams);
    params.set("q", query);
    if (storeIds.length) params.set("stores", storeIds.join(","));
    navigate(`/search?${params.toString()}`);
  }
  return (
    <form
      className={`search-form ${compact ? "compact" : ""}`}
      onSubmit={submit}
      role="search"
    >
      <div className="search-controls">
        <div className="search-input-wrap">
          <Search size={21} strokeWidth={1.6} aria-hidden="true" />
          <label className="sr-only" htmlFor="book-search">
            Book title, author or ISBN
          </label>
          <input
            id="book-search"
            type="search"
            placeholder="A title, an author, a new beginning…"
            value={value}
            maxLength={240}
            onChange={(e) => {
              setValue(e.target.value);
              setError("");
            }}
            aria-describedby="search-hint"
            aria-invalid={!!error}
            autoComplete="off"
          />
        </div>
        <button className="button primary" type="submit">
          {cancelled ? "Start search" : "Search books"} <ArrowRight size={17} />
        </button>
        {busy && onCancel && (
          <button
            className="button cancel-search"
            type="button"
            onClick={onCancel}
          >
            <X size={16} /> Cancel search
          </button>
        )}
      </div>
      <p id="search-hint" className={error ? "form-error" : "search-hint"}>
        {error || "Search by title, author, or ISBN"}
      </p>
    </form>
  );
}
function Ornament({ className = "" }: { className?: string }) {
  return (
    <div className={`ornament ${className}`} aria-hidden="true">
      <span />
      <i>✧</i>
      <span />
    </div>
  );
}
function Home({ state }: { state: CatalogState }) {
  const [params, setParams] = useSearchParams();
  const storeIds = (params.get("stores") ?? "").split(",").filter(Boolean);
  function applySources(ids: string[]) {
    const next = new URLSearchParams(params);
    next.set("stores", ids.join(","));
    setParams(next);
  }
  function recommendationUrl(query: string) {
    const next = new URLSearchParams(params);
    next.set("q", query);
    return `/search?${next.toString()}`;
  }
  return (
    <>
      <section className="hero section-width">
        <div className="hero-copy">
          <p className="eyebrow">A book search for Pakistan</p>
          <h1>
            Your next read,
            <br />
            one search away<span className="brass">.</span>
          </h1>
          <p className="hero-description">
            Somewhere, your book is waiting.
            <br className="desktop-break" /> Let’s find the shelf it’s on.
          </p>
          <SearchForm storeIds={storeIds} />
          <BookstoreChooser
            catalog={state.catalog}
            error={state.error}
            loading={state.loading}
            onRetry={state.retry}
            storeIds={storeIds}
            onApply={applySources}
          />
          <div className="search-starters">
            <span>A little inspiration</span>
            {recommendations.slice(0, 3).map((q) => (
              <Link key={q} to={recommendationUrl(q)}>
                {q}
                <ArrowUpRight size={12} />
              </Link>
            ))}
          </div>
        </div>
        <div className="hero-art reading-room-art">
          <img
            src="/images/library-1000.webp"
            srcSet="/images/library-560.webp 560w, /images/library-1000.webp 1000w"
            sizes="(max-width: 640px) 90vw, 40vw"
            width="1000"
            height="1200"
            alt="Warm wooden shelves filled with books"
          />
          <span className="art-caption">
            A little curiosity. A world of possibilities.
          </span>
        </div>
      </section>
      <div className="shelf-note section-width" data-reveal>
        <span className="tiny-diamond">◆</span>
        <p>Many bookstores. One place to look.</p>
        <span className="shelf-note-detail">
          From familiar favourites to independent shelves.
        </span>
        <Link to="/bookstores">
          Explore the bookstores <ArrowRight size={15} />
        </Link>
      </div>
      <section className="home-stores section-width" data-reveal>
        <p className="eyebrow centered">
          Discover across Pakistani bookshelves
        </p>
        <div
          className="store-wordmarks"
          aria-label="Some of the bookstores in our directory"
        >
          <span>
            Book Corner<small>JHELUM</small>
          </span>
          <span className="wordmark-liberty">
            liberty<span>books</span>
          </span>
          <span className="wordmark-super">
            superbooks<span>THE READER’S COMPANION</span>
          </span>
          <span className="wordmark-sang">
            Sang-e-meel<small>PUBLICATIONS</small>
          </span>
          <span className="wordmark-feroz">
            Readings<small>BOOKS & BEYOND</small>
          </span>
        </div>
        <p className="fine-print centered">
          Search coverage varies by store.{" "}
          <Link to="/bookstores">
            See availability and coverage <ArrowUpRight size={12} />
          </Link>
        </p>
      </section>
      <section className="how-section section-width" data-reveal>
        <div className="section-intro">
          <p className="eyebrow">Less searching, more reading</p>
          <h2>
            A shorter way
            <br />
            to your next chapter.
          </h2>
          <Link className="text-link" to="/how-it-works">
            A look behind the shelves <ArrowRight size={16} />
          </Link>
        </div>
        <div className="steps">
          <Step
            number="01"
            title="Tell us the book"
            text="A title you can’t forget, an author you love, or an ISBN for the exact edition."
          />
          <Step
            number="02"
            title="We look through the shelves"
            text="We check selected bookstores and bring their matching listings together."
          />
          <Step
            number="03"
            title="Find it. Make it yours."
            text="Compare the details, then visit the bookstore to confirm stock and buy directly."
          />
        </div>
      </section>
      <section className="reading-note section-width" data-reveal>
        <div className="note-illustration">
          <BookOpen size={44} strokeWidth={1} />
          <span>✧</span>
        </div>
        <p className="eyebrow">For the love of a good book</p>
        <h2>
          There’s always another
          <br />
          story waiting for you.
        </h2>
        <p>
          From Urdu classics to your next unexpected favourite.
          <br /> Every good read starts with a little khoj.
        </p>
        <a
          href="#book-search"
          className="text-link"
          onClick={() => document.getElementById("book-search")?.focus()}
        >
          Find your next read <ArrowDown size={15} />
        </a>
      </section>
      {state.error && (
        <div className="home-service-note section-width">
          <CircleAlert size={16} />
          <p>
            The search service is currently unavailable. You can still explore
            how KitabKhoj works.
          </p>
          <button className="text-button" onClick={state.retry}>
            Reconnect
          </button>
        </div>
      )}
    </>
  );
}
function Step({
  number,
  title,
  text,
}: {
  number: string;
  title: string;
  text: string;
}) {
  return (
    <article className="step">
      <span className="step-number">{number}</span>
      <div>
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
    </article>
  );
}

function BookCover({ offer }: { offer: Offer }) {
  const [failed, setFailed] = useState(false);
  const src = safeUrl(offer.imageUrl);
  return (
    <div className="book-cover">
      {src && !failed ? (
        <img
          src={src}
          alt={`Cover of ${offer.title}`}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="cover-fallback">
          <BookOpen size={23} strokeWidth={1} />
          <span>{offer.title}</span>
          <small>{offer.author || "A story awaits"}</small>
          <span className="cover-flourish">✧</span>
        </div>
      )}
    </div>
  );
}
function OfferCard({ offer }: { offer: Offer }) {
  const href = safeUrl(offer.url);
  return (
    <article className="offer-card">
      <BookCover offer={offer} />
      <div className="offer-info">
        <p className="offer-store">{offer.storeName}</p>
        <h3>{offer.title}</h3>
        {offer.author && <p className="offer-author">{offer.author}</p>}
        <span
          className={`stock-badge ${offer.availability === "in_stock" ? "available" : ""}`}
        >
          {offer.availability === "in_stock" && <span className="status-dot" />}
          {availabilityLabels[offer.availability]}
        </span>
        <span
          className={`format-badge ${offerFormat(offer) === "unknown" ? "format-unknown" : ""}`}
        >
          {formatLabels[offerFormat(offer)]}
        </span>
        <p className="offer-price">
          {offer.metadata?.priceKind === "list"
            ? "List price: "
            : offer.metadata?.priceKind === "from"
              ? "From "
              : ""}
          {priceLabel(offer)}
        </p>
        <p className="offer-meta">{offer.language || "Language not listed"}</p>
        {offer.isbn && <p className="offer-isbn">ISBN {offer.isbn}</p>}
        {href ? (
          <a
            className="button store-link"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
          >
            View at store <ArrowUpRight size={15} />
            <span className="sr-only">
              {" "}
              — {offer.storeName}, opens in a new tab
            </span>
          </a>
        ) : (
          <span className="muted">Store link unavailable</span>
        )}
      </div>
    </article>
  );
}
function SearchPage({ state }: { state: CatalogState }) {
  const { catalog } = state;
  const [params, setParams] = useSearchParams();
  const query = (params.get("q") || "").trim();
  const storeIds = (params.get("stores") || "").split(",").filter(Boolean);
  const [attempt, setAttempt] = useState(0);
  const filters = readFilters(params);
  const { snapshot, error, starting, updatingFilters, cancelled, cancel } =
    useSearch(query, storeIds, attempt, filters);
  const offers = snapshot?.offers ?? [];
  const totalOffers = snapshot?.totalOffers ?? offers.length;
  const filtered = filterOffers(offers, filters);
  const foundStores: Array<[string, string]> = snapshot?.facets?.stores.map(
    (store) => [store.id, store.name],
  ) ?? [
    ...new Map(
      offers.map((offer) => [offer.storeId, offer.storeName]),
    ).entries(),
  ];
  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (
      !value ||
      (key === "language" && value === "all") ||
      (key === "sort" && value === "relevance") ||
      (key === "availability" && value === "all")
    )
      next.delete(key);
    else next.set(key, value);
    setParams(next);
  }
  function setPrice(min: string, max: string) {
    const next = new URLSearchParams(params);
    for (const [key, value] of [
      ["minPrice", min],
      ["maxPrice", max],
    ]) {
      if (value === "") next.delete(key);
      else next.set(key, value);
    }
    setParams(next);
  }
  function clearFilters(includeAll = false) {
    const next = new URLSearchParams(params);
    for (const key of [
      "format",
      "language",
      "minPrice",
      "maxPrice",
      "store",
      "sort",
      "availability",
    ])
      next.delete(key);
    if (includeAll) next.set("availability", "all");
    setParams(next);
  }
  const busy = !cancelled && (starting || snapshot?.state === "running");
  const progress = snapshot?.progress;
  function applySources(ids: string[]) {
    const next = new URLSearchParams(params);
    next.set("stores", ids.join(","));
    if (next.get("store") && !ids.includes(next.get("store")!))
      next.delete("store");
    if (next.toString() === params.toString()) setAttempt((value) => value + 1);
    setParams(next);
  }
  function startSearch(value: string) {
    const next = new URLSearchParams(params);
    next.set("q", value);
    if (next.toString() === params.toString())
      setAttempt((current) => current + 1);
    else setParams(next);
  }
  return (
    <div className="search-page section-width">
      <div className="search-heading">
        <p className="eyebrow">Every shelf has a possibility</p>
        <h1>
          Let’s find your next read<span className="brass">.</span>
        </h1>
        <SearchForm
          initial={query}
          compact
          storeIds={storeIds}
          busy={busy}
          cancelled={cancelled}
          onSearch={startSearch}
          onCancel={cancel}
        />
      </div>
      <BookstoreChooser
        catalog={catalog}
        error={state.error}
        loading={state.loading}
        onRetry={state.retry}
        storeIds={storeIds}
        onApply={applySources}
        searchOnApply={!!query}
      />
      <section className="results-section" aria-labelledby="results-title">
        <div className="results-heading">
          <div>
            <p className="eyebrow">The search for a good story</p>
            <h2 id="results-title">Where we found it</h2>
            <p className="query-caption">
              {query ? (
                <>
                  On the shelves for <em>“{query}”</em>
                </>
              ) : (
                "Start with a title, author or ISBN."
              )}
            </p>
          </div>
          <div className="result-count" role="status" aria-live="polite">
            {(busy || updatingFilters) && <span className="loading-dot" />}
            {updatingFilters
              ? "Updating filters…"
              : busy
                ? snapshot
                  ? `${filtered.length} ${filtered.length === 1 ? "listing" : "listings"} so far`
                  : "Starting search…"
                : snapshot
                  ? `${filtered.length} ${filtered.length === 1 ? "listing" : "listings"}`
                  : ""}
          </div>
        </div>
        {cancelled && (
          <div className="search-status-panel" role="status">
            <strong>Search updates stopped.</strong>
            <p>
              {snapshot?.offers.length
                ? "Results received so far are kept below."
                : "No listings had arrived before cancellation."}{" "}
              Use Start search above to check again.
            </p>
          </div>
        )}
        {error && (
          <div className="error-panel" role="alert">
            <CircleAlert size={22} />
            <div>
              <h3>
                {snapshot
                  ? "We lost touch with the shelves."
                  : "The shelves are a little out of reach."}
              </h3>
              <p>{error}</p>
              {snapshot && <p>Any results below may be incomplete.</p>}
              <button
                className="button"
                onClick={() => setAttempt((n) => n + 1)}
              >
                Try again <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}
        {(busy || snapshot) && (
          <div className="search-progress">
            <div className="progress-copy">
              <span>
                {progress
                  ? `${progress.completed} of ${progress.total} bookstores checked`
                  : "Opening the reading room…"}
              </span>
              {progress && progress.failed > 0 && (
                <span>
                  {progress.failed} {progress.failed === 1 ? "store" : "stores"}{" "}
                  couldn’t be checked
                </span>
              )}
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-label="Bookstores checked"
              aria-valuemin={0}
              aria-valuemax={progress?.total || 1}
              aria-valuenow={progress?.completed || 0}
            >
              <span
                style={{
                  width: `${progress ? (progress.completed / Math.max(progress.total, 1)) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
        )}
        <ResultFilters
          filters={filters}
          facets={snapshot?.facets}
          stores={foundStores}
          onChange={setFilter}
          onPrice={setPrice}
          onClear={() => clearFilters()}
        />
        {busy && (
          <p className="fine-print">
            Faster stores appear first. Slower stores may take a few minutes,
            including a paced retry when the store is busy.
          </p>
        )}
        {snapshot && totalOffers > 0 && !updatingFilters && (
          <div className="listing-summary" role="status">
            <div>
              <strong>
                {totalOffers} {totalOffers === 1 ? "listing" : "listings"} found
                {busy ? " so far" : ""}.
              </strong>{" "}
              <span>
                {filtered.length === totalOffers
                  ? "All returned listings are shown below."
                  : `${filtered.length} shown; ${totalOffers - filtered.length} hidden by your filters.`}
              </span>
            </div>
            {filtered.length < totalOffers && (
              <button className="button" onClick={() => clearFilters(true)}>
                Show all found listings <ArrowRight size={15} />
              </button>
            )}
          </div>
        )}
        {filtered.length > 0 && (
          <div className="offers-grid">
            {filtered.map((o) => (
              <OfferCard key={`${o.storeId}-${o.id}`} offer={o} />
            ))}
          </div>
        )}
        {busy && !filtered.length && !error && (
          <div className="search-waiting">
            <div className="waiting-icon">
              <BookOpen size={38} strokeWidth={1} />
              <span>✧</span>
            </div>
            <h3>A little khoj is underway.</h3>
            <p>
              We’re checking the selected bookstores.
              <br />
              Matching books will appear here as we find them.
            </p>
          </div>
        )}
        {!busy &&
          !cancelled &&
          !updatingFilters &&
          snapshot &&
          !filtered.length && (
            <div className="empty-state">
              <BookOpen size={40} strokeWidth={1} />
              <h3>
                {totalOffers
                  ? "Books were found, but your filters hide them."
                  : progress?.failed === progress?.total
                    ? "We couldn’t check the shelves this time."
                    : "This chapter is still waiting to be found."}
              </h3>
              <p>
                {totalOffers
                  ? "No listings match these filters. Try including other stock statuses or clearing the format, language, price and store filters."
                  : progress?.failed
                    ? "Some bookstores couldn’t be checked. This does not mean the book is unavailable. Try another search or check those stores directly."
                    : "No matching listings were returned. Try a shorter title, the author’s name, or an exact ISBN."}
              </p>
            </div>
          )}
        {snapshot && (
          <details className="coverage">
            <summary>
              <span>
                <Globe2 size={16} /> A note on this search
              </span>
              <ChevronDown size={16} />
            </summary>
            <div className="coverage-content">
              <p>
                Availability and prices come from the store’s page and can
                change. Confirm the edition, delivery charges and final price at
                the bookstore. Unchecked sources are never counted as “no
                matches”.
              </p>
              <ul>
                {snapshot.sources.map((s) => (
                  <li key={s.storeId}>
                    <span>
                      {catalog?.stores.find((st) => st.id === s.storeId)
                        ?.name || s.storeId}
                    </span>
                    <span
                      className={
                        s.status === "matched" ? "source-success" : "muted"
                      }
                    >
                      {cancelled && s.status === "pending"
                        ? "Updates stopped"
                        : sourceLabels[s.status]}
                      {s.cached ? " · Recent cached check" : ""}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="fine-print">
                Search started{" "}
                {new Date(snapshot.createdAt).toLocaleString("en-PK", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
                . Each listing may have been checked earlier; cached checks are
                labelled above.
              </p>
            </div>
          </details>
        )}
      </section>
      <div className="search-bottom-note">
        <Heart size={15} strokeWidth={1.4} />
        <p>The next chapter starts at a local bookstore.</p>
      </div>
    </div>
  );
}
function BookstoresPage({ state }: { state: CatalogState }) {
  return (
    <div className="directory-page section-width">
      <div className="page-intro">
        <p className="eyebrow">Many shelves. One reading room.</p>
        <h1>
          A country full of stories<span className="brass">.</span>
        </h1>
        <p>
          Meet the bookstores in our directory. Search coverage is still
          growing; each source’s status tells you what to expect.
        </p>
      </div>
      <div className="directory-note">
        <LibraryBig size={22} />
        <p>
          Default sources are included in a new search. Experimental sources can
          be added from “Choose bookstores”. A listed store is not a guarantee
          that we can check its stock.
        </p>
      </div>
      {state.error ? (
        <div className="error-panel" role="alert">
          <CircleAlert />
          <div>
            <p>{state.error}</p>
            <button className="button" onClick={state.retry}>
              Try again
            </button>
          </div>
        </div>
      ) : !state.catalog ? (
        <p role="status">Opening the bookstore directory…</p>
      ) : (
        <div className="directory-grid">
          {state.catalog.stores.map((s) => (
            <article className="directory-card" key={s.id}>
              <div className="directory-card-top">
                <span className="store-monogram">{s.name.charAt(0)}</span>
                <span
                  className={`directory-badge ${!s.enabled ? "restricted" : ""}`}
                >
                  {!s.enabled
                    ? "Not searchable"
                    : s.defaultSelected
                      ? "Default source"
                      : "Experimental"}
                </span>
              </div>
              <h2>{s.name}</h2>
              <p>
                {s.verification === "initial_verified"
                  ? "Initial search and stock checks passed. Live access can still vary."
                  : !s.enabled
                    ? "Automated search is not currently available. Visit this bookstore directly."
                    : s.defaultSelected
                      ? "Included by default. Live access and stock accuracy are still being validated."
                      : "An additional source to try. Search and stock accuracy are not yet validated."}
              </p>
              {safeUrl(s.origin) && (
                <a
                  className="text-link"
                  href={safeUrl(s.origin)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Visit bookstore <ArrowUpRight size={15} />
                  <span className="sr-only">
                    {" "}
                    — {s.name}, opens in a new tab
                  </span>
                </a>
              )}
            </article>
          ))}
        </div>
      )}
      <div className="directory-cta">
        <h2>Know what you’re looking for?</h2>
        <Link className="button primary" to="/find">
          Find a book <ArrowRight size={16} />
        </Link>
      </div>
    </div>
  );
}
function HowPage() {
  return (
    <div className="about-page section-width">
      <div className="page-intro">
        <p className="eyebrow">A little khoj goes a long way</p>
        <h1>
          Less tab-hopping.
          <br />
          More page-turning<span className="brass">.</span>
        </h1>
        <p>
          We bring the search together, so you can spend a little less time
          looking and a little more time reading.
        </p>
      </div>
      <div className="about-layout">
        <div className="about-art">
          <ReadingWindow />
        </div>
        <div className="steps">
          <Step
            number="01"
            title="Begin with a book"
            text="Search by title, author or ISBN. An ISBN is especially useful when you want a particular edition. You can choose which bookstores to include."
          />
          <Step
            number="02"
            title="Watch the shelves come together"
            text="KitabKhoj checks the selected stores’ public listings. Results appear as they arrive, with price, edition and stock information where the store provides it."
          />
          <Step
            number="03"
            title="Continue at the bookstore"
            text="Choose a listing to open the original page. Confirm the details and place your order directly with that bookstore."
          />
        </div>
      </div>
      <section className="faq-section">
        <p className="eyebrow">Between the lines</p>
        <h2>A few things worth knowing.</h2>
        {[
          [
            "Can I buy books on KitabKhoj?",
            "KitabKhoj helps you find a book. Your purchase, payment, shipping and any returns are handled directly by the bookstore you choose.",
          ],
          [
            "Are the prices and stock guaranteed?",
            "They reflect the information returned from the store, which may include a recent cached check. Stock can change and prices may exclude delivery. Always confirm the final details on the original page.",
          ],
          [
            "Why might a bookstore have no results?",
            "A store can be busy, restrict automated search, or use a catalogue we cannot read yet. We show when a store could not be checked separately from a completed search with no matches.",
          ],
          [
            "Does KitabKhoj search every bookstore?",
            "Coverage is limited to the sources in our directory, with different levels of validation. Default sources are selected automatically; you can opt into additional experimental sources.",
          ],
          [
            "How do I find the exact edition?",
            "Use the ISBN when you know it, then compare the binding, language, publisher and other edition details on the bookstore’s page before ordering.",
          ],
        ].map(([q, a]) => (
          <details key={q} className="faq">
            <summary>
              {q}
              <ChevronDown size={17} />
            </summary>
            <p>{a}</p>
          </details>
        ))}
      </section>
      <div className="directory-cta">
        <h2>Your next story is out there.</h2>
        <Link to="/find" className="button primary">
          Let’s find it <ArrowRight size={16} />
        </Link>
      </div>
    </div>
  );
}
function Footer() {
  return (
    <footer className="footer section-width">
      <Ornament />
      <div className="footer-top">
        <Brand />
        <p>One search. More shelves.</p>
        <span className="footer-urdu" lang="ur" dir="rtl">
          ہر کتاب کی تلاش
        </span>
      </div>
      <div className="footer-bottom">
        <span>
          © {new Date().getFullYear()} KitabKhoj. Made with a love for books.
        </span>
        <div>
          <Link to="/bookstores">Our bookstores</Link>
          <Link to="/how-it-works">How it works</Link>
          <a href="#top">Back to top ↑</a>
        </div>
      </div>
    </footer>
  );
}
function PageEffects() {
  const location = useLocation();
  const navigationQuery = new URLSearchParams(location.search);
  const navigationKey = [
    location.pathname,
    navigationQuery.get("q"),
    navigationQuery.get("stores"),
  ].join("|");
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title = `${location.pathname === "/multi-book" ? "Find multiple books" : ["/search", "/find"].includes(location.pathname) ? "Find a book" : location.pathname === "/bookstores" ? "Bookstores" : location.pathname === "/how-it-works" ? "How it works" : "One search. More shelves."} — KitabKhoj`;
  }, [navigationKey]);
  return null;
}
export function App() {
  const state = useCatalog();
  const navigate = useNavigate();
  const location = useLocation();
  const transitioning = useRef(false);
  const session = useSearchSession();
  if (
    location.pathname === "/search" &&
    new URLSearchParams(location.search).get("q")?.trim()
  ) {
    session.current.searchUrl = location.pathname + location.search;
  }
  const searchUrl = session.current.searchUrl ?? "/find";
  function transitionLink(event: MouseEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const anchor =
      event.target instanceof Element ? event.target.closest("a") : null;
    if (
      !(anchor instanceof HTMLAnchorElement) ||
      !anchor.hasAttribute("href") ||
      anchor.hasAttribute("download") ||
      (anchor.target && anchor.target !== "_self")
    )
      return;
    const url = new URL(anchor.href);
    if (
      ![
        "/",
        "/find",
        "/search",
        "/multi-book",
        "/bookstores",
        "/how-it-works",
      ].includes(url.pathname)
    )
      return;
    if (
      url.origin !== window.location.origin ||
      url.pathname === location.pathname ||
      url.hash
    )
      return;
    const doc = document as Document & {
      startViewTransition?: (update: () => void) => { finished: Promise<void> };
    };
    if (!doc.startViewTransition || transitioning.current) return;
    event.preventDefault();
    transitioning.current = true;
    document.documentElement.dataset.pageTransition = "true";
    try {
      const transition = doc.startViewTransition(() =>
        flushSync(() => navigate(url.pathname + url.search)),
      );
      void transition.finished
        .catch(() => {})
        .finally(() => {
          transitioning.current = false;
          delete document.documentElement.dataset.pageTransition;
        });
    } catch {
      transitioning.current = false;
      delete document.documentElement.dataset.pageTransition;
      navigate(url.pathname + url.search);
    }
  }
  return (
    <div className="site-frame" id="top" onClickCapture={transitionLink}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div className="jali-top" aria-hidden="true" />
      <Header searchUrl={searchUrl} />
      <main id="main" tabIndex={-1}>
        <PageEffects />
        <PageMotion />
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route
            path="/find"
            element={
              searchUrl !== "/find" ? (
                <Navigate to={searchUrl} replace />
              ) : (
                <Home state={state} />
              )
            }
          />
          <Route path="/search" element={<SearchPage state={state} />} />
          <Route path="/multi-book" element={<MultiBookPage state={state} />} />
          <Route
            path="/bookstores"
            element={<BookstoresPage state={state} />}
          />
          <Route path="/how-it-works" element={<HowPage />} />
          <Route
            path="*"
            element={
              <div className="not-found section-width">
                <p className="eyebrow">A page out of place</p>
                <h1>This story took a wrong turn.</h1>
                <p>Let’s get you back to the reading room.</p>
                <Link className="button primary" to="/">
                  Back home <ArrowRight size={16} />
                </Link>
              </div>
            }
          />
        </Routes>
      </main>
      <Footer />
    </div>
  );
}
