import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, Plus, X } from "lucide-react";
import { useCatalog } from "./api";
import { useBatchSearch } from "./useBatchSearch";
import { useSearchSession } from "./SearchSession";
import { BookstoreChooser } from "./BookstoreChooser";
import { availabilityLabels, priceLabel, safeUrl, sourceLabels } from "./lib";
import {
  groupBookstores,
  MAX_BOOKS,
  validateBookList,
  type BookCheck,
  type StoreBundle,
} from "./multiBook";

type CatalogState = ReturnType<typeof useCatalog>;

function Bundle({
  bundle,
  checks,
}: {
  bundle: StoreBundle;
  checks: BookCheck[];
}) {
  return (
    <article
      className="bundle-card"
      aria-label={`${bundle.storeName}: ${bundle.matched} of ${checks.length} books`}
    >
      <div className="bundle-heading">
        <h3>{bundle.storeName}</h3>
        <span className="bundle-badge">
          {bundle.allInStock
            ? "All books in stock"
            : bundle.complete
              ? "All books listed · check stock"
              : `${bundle.matched} of ${checks.length} listed`}
        </span>
      </div>
      <ul className="bundle-books">
        {checks.map((check, index) => {
          const offer = bundle.offers[index];
          const source = check.snapshot?.sources.find(
            (item) => item.storeId === bundle.storeId,
          );
          const missing =
            check.status === "failed"
              ? "Search could not be completed"
              : check.status === "cancelled"
                ? "Search stopped before this book was found"
                : check.status !== "completed"
                  ? "Still checking this book"
                  : source && !["matched", "no_match"].includes(source.status)
                    ? sourceLabels[source.status]
                    : "No distinct listing found";
          return (
            <li key={index}>
              <div>
                <span className="bundle-query">{check.query}</span>
                {offer ? (
                  <>
                    <a
                      href={safeUrl(offer.url)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {offer.title} <ArrowUpRight size={14} />
                    </a>
                    <small>
                      {[offer.author, offer.binding, offer.language]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    <span>
                      {priceLabel(offer)} ·{" "}
                      {availabilityLabels[offer.availability]}
                    </span>
                  </>
                ) : (
                  <span>{missing}</span>
                )}
              </div>
              {offer && (
                <a
                  className="button"
                  href={safeUrl(offer.url)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`View ${check.query} at ${bundle.storeName}`}
                >
                  View book <ArrowUpRight size={14} />
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </article>
  );
}

function MultiBookResults({
  queries,
  storeIds,
  generation,
}: {
  queries: string[];
  storeIds: string[];
  generation: number;
}) {
  const { checks, stopped, error, cancel } = useBatchSearch(
    queries,
    storeIds,
    generation,
  );
  const busy =
    !stopped &&
    checks.some((check) => ["queued", "running"].includes(check.status));
  const bundles = groupBookstores(checks);
  const full = bundles.filter((bundle) => bundle.complete);
  const partial = bundles.filter((bundle) => !bundle.complete);
  const finished = checks.filter((check) =>
    ["completed", "failed"].includes(check.status),
  ).length;
  const failures = checks.filter(
    (check) =>
      check.status === "failed" ||
      check.snapshot?.sources.some(
        (source) => !["matched", "no_match", "pending"].includes(source.status),
      ),
  ).length;
  return (
    <section className="multi-results" aria-label="Multi-book search results">
      <div className="bundle-heading">
        <h2>One bookstore, your whole list.</h2>
        {busy && (
          <button className="button" onClick={cancel}>
            Cancel multi-book search
          </button>
        )}
      </div>
      <p role="status">
        {stopped
          ? "Search stopped. Received listings are kept below."
          : busy
            ? `Checking your list… ${finished} of ${checks.length} book searches finished.`
            : `Search finished. ${full.length} ${full.length === 1 ? "bookstore lists" : "bookstores list"} every requested book.`}
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <p>
        Results are possible title or ISBN matches. Check the title and edition
        before buying. Stock and prices can change; links open individual books,
        not a combined cart.
      </p>
      {!!failures && (
        <p className="form-error" role="alert">
          Some books or bookstores could not be checked. Missing results do not
          mean those books are unavailable.
        </p>
      )}
      <details className="multi-progress">
        <summary>Progress for each book</summary>
        <ul>
          {checks.map((check, index) => (
            <li key={index}>
              <strong>{check.query}</strong> —{" "}
              {check.error ||
                {
                  queued: "Waiting to search",
                  running: "Checking bookstores",
                  completed: "Checked",
                  failed: "Could not search",
                  cancelled: "Stopped",
                }[check.status]}
            </li>
          ))}
        </ul>
      </details>
      {full.length > 0 ? (
        <>
          <h3>Bookstores with listings for every book</h3>
          {full.map((bundle) => (
            <Bundle key={bundle.storeId} bundle={bundle} checks={checks} />
          ))}
        </>
      ) : (
        <div className="listing-summary">
          <p>
            {busy
              ? "No bookstore has returned a listing for every book yet. Results will appear as checks finish."
              : stopped
                ? "No complete bookstore list was found before you stopped the search."
                : "We didn’t find a single bookstore with distinct listings for every requested book."}
          </p>
        </div>
      )}
      {partial.length > 0 && (
        <details className="multi-partial">
          <summary>
            Partial matches — {partial.length}{" "}
            {partial.length === 1 ? "bookstore" : "bookstores"}
          </summary>
          {partial.map((bundle) => (
            <Bundle key={bundle.storeId} bundle={bundle} checks={checks} />
          ))}
        </details>
      )}
    </section>
  );
}

export function MultiBookPage({ state }: { state: CatalogState }) {
  const session = useSearchSession();
  const [books, setBooks] = useState(
    session.current.multiForm?.books ?? ["", ""],
  );
  const [storeIds, setStoreIds] = useState<string[]>(
    session.current.multiForm?.storeIds ?? [],
  );
  const [error, setError] = useState("");
  const [run, setRun] = useState<
    | {
        id: number;
        queries: string[];
        storeIds: string[];
      }
    | undefined
  >(session.current.multiForm?.run);
  useEffect(() => {
    session.current.multiForm = { books, storeIds, run };
  }, [books, storeIds, run, session]);
  function submit(event: FormEvent) {
    event.preventDefault();
    const invalid = validateBookList(books);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError("");
    setRun((current) => ({
      id: (current?.id ?? 0) + 1,
      queries: books.map((book) => book.trim()),
      storeIds: [...storeIds],
    }));
  }
  return (
    <div className="section-width multi-page">
      <p className="eyebrow">Build your reading stack</p>
      <h1>Many books. One bookstore.</h1>
      <p>
        Add the books you want, then find bookstores that list them all. Use
        exact titles or ISBNs for more precise matches.
      </p>
      <form
        onSubmit={submit}
        className="multi-form"
        aria-label="Your book list"
      >
        <div className="multi-book-inputs">
          {books.map((book, index) => (
            <div className="multi-book-row" key={index}>
              <label htmlFor={`multi-book-${index}`}>Book {index + 1}</label>
              <div>
                <input
                  id={`multi-book-${index}`}
                  value={book}
                  maxLength={240}
                  placeholder="Book title or ISBN"
                  aria-invalid={!!error}
                  aria-describedby={error ? "multi-book-error" : undefined}
                  onChange={(event) => {
                    setBooks((current) =>
                      current.map((value, i) =>
                        i === index ? event.target.value : value,
                      ),
                    );
                    setError("");
                  }}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove book ${index + 1}`}
                  disabled={books.length <= 2}
                  onClick={() => {
                    setBooks((current) =>
                      current.filter((_, i) => i !== index),
                    );
                    setError("");
                  }}
                >
                  <X size={18} />
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="multi-actions">
          <button
            type="button"
            className="button"
            disabled={books.length >= MAX_BOOKS}
            onClick={() => setBooks((current) => [...current, ""])}
          >
            <Plus size={16} /> Add another book
          </button>
          <span>
            {books.length} of {MAX_BOOKS} books
          </span>
        </div>
        {error && (
          <p id="multi-book-error" className="form-error" role="alert">
            {error}
          </p>
        )}
        <BookstoreChooser
          catalog={state.catalog}
          error={state.error}
          loading={state.loading}
          onRetry={state.retry}
          storeIds={storeIds}
          onApply={setStoreIds}
        />
        <p className="search-hint">
          Book list and bookstore changes apply when you search again. A new
          search replaces the results below.
        </p>
        <button type="submit" className="button primary">
          {run ? "Search this list again" : "Find bookstores for all books"}
        </button>
      </form>
      {run && (
        <MultiBookResults
          key={run.id}
          queries={run.queries}
          storeIds={run.storeIds}
          generation={run.id}
        />
      )}
    </div>
  );
}
