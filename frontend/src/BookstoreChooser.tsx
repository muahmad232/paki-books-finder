import { useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  LibraryBig,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { Catalog } from "./types";

interface Props {
  catalog?: Catalog;
  error: string;
  loading: boolean;
  onRetry: () => void;
  storeIds: string[];
  onApply: (ids: string[]) => void;
  searchOnApply?: boolean;
}

export function BookstoreChooser({
  catalog,
  error,
  loading,
  onRetry,
  storeIds,
  onApply,
  searchOnApply = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[] | null>(null);
  const selected = storeIds.length
    ? storeIds
    : (catalog?.defaultStoreIds ?? []);
  const choices = draft ?? selected;
  function apply() {
    const ids = choices.filter((id) =>
      catalog?.stores.some((store) => store.id === id && store.enabled),
    );
    if (!ids.length) return;
    onApply(ids);
    setOpen(false);
  }
  return (
    <div className="bookstore-chooser">
      <div className="search-source-control">
        <span>
          <LibraryBig size={16} />
          {selected.length
            ? `${selected.length} bookstores selected`
            : "Default bookstores"}
        </span>
        <button
          type="button"
          className="text-button"
          aria-expanded={open}
          aria-controls="source-picker"
          onClick={() => {
            setDraft(null);
            if (!open && !catalog && !loading) onRetry();
            setOpen(!open);
          }}
        >
          <SlidersHorizontal size={15} /> Choose bookstores{" "}
          <ChevronDown size={14} />
        </button>
      </div>
      {open && (
        <section
          id="source-picker"
          className="source-picker"
          aria-label="Choose bookstores"
        >
          <div className="picker-heading">
            <div>
              <h3>Your search, your shelves.</h3>
              <p>
                Choose which bookstores to check. Extra sources may take longer
                or have incomplete coverage.
              </p>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close bookstore selection"
              onClick={() => setOpen(false)}
            >
              <X size={20} />
            </button>
          </div>
          {catalog ? (
            <>
              <div className="source-options">
                {catalog.stores
                  .filter((store) => store.enabled)
                  .map((store) => (
                    <label key={store.id}>
                      <input
                        type="checkbox"
                        checked={choices.includes(store.id)}
                        onChange={(event) =>
                          setDraft(
                            event.target.checked
                              ? [...choices, store.id]
                              : choices.filter((id) => id !== store.id),
                          )
                        }
                      />
                      <span>
                        {store.name}
                        <small>
                          {store.defaultSelected
                            ? "Default source"
                            : "Additional source"}
                        </small>
                      </span>
                    </label>
                  ))}
              </div>
              <div className="picker-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setDraft(catalog.defaultStoreIds)}
                >
                  Reset to defaults
                </button>
                <div className="picker-confirm">
                  <button
                    type="button"
                    className="button"
                    onClick={() => setOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={!choices.length}
                    onClick={apply}
                  >
                    {searchOnApply ? "Search" : "Use"} {choices.length}{" "}
                    {choices.length === 1 ? "bookstore" : "bookstores"}{" "}
                    <ArrowRight size={16} />
                  </button>
                </div>
              </div>
            </>
          ) : error ? (
            <div role="alert">
              <p>{error}</p>
              <button
                type="button"
                className="button"
                onClick={onRetry}
                disabled={loading}
              >
                Retry bookstores
              </button>
            </div>
          ) : (
            <p role="status">Loading bookstores…</p>
          )}
        </section>
      )}
    </div>
  );
}
