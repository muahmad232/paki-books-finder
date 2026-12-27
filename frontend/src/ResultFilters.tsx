import { useEffect, useState, type FormEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { formatLabels } from "./filters";
import type { SearchFilters, SearchSnapshot } from "./types";
import "./result-filters.css";

interface Props {
  filters: SearchFilters;
  facets?: SearchSnapshot["facets"];
  stores: Array<[string, string]>;
  onChange: (key: string, value: string) => void;
  onPrice: (min: string, max: string) => void;
  onClear: () => void;
}
export function ResultFilters({
  filters,
  facets,
  stores,
  onChange,
  onPrice,
  onClear,
}: Props) {
  const [localStock, setLocalStock] = useState(filters.stock);
  useEffect(() => {
    setLocalStock(filters.stock);
  }, [filters.stock]);
  const [min, setMin] = useState(
      filters.minPrice === undefined ? "" : String(filters.minPrice),
    ),
    [max, setMax] = useState(
      filters.maxPrice === undefined ? "" : String(filters.maxPrice),
    ),
    [error, setError] = useState("");
  useEffect(() => {
    setMin(filters.minPrice === undefined ? "" : String(filters.minPrice));
    setMax(filters.maxPrice === undefined ? "" : String(filters.maxPrice));
    setError("");
  }, [filters.minPrice, filters.maxPrice]);
  function submit(e: FormEvent) {
    e.preventDefault();
    const low = min === "" ? undefined : Number(min),
      high = max === "" ? undefined : Number(max);
    if (
      [low, high].some(
        (value) =>
          value !== undefined &&
          (!Number.isFinite(value) || value < 0 || value > 100000000),
      )
    ) {
      setError("Enter a valid PKR price between 0 and 100,000,000.");
      return;
    }
    if (low !== undefined && high !== undefined && low > high) {
      setError("Minimum price must not exceed maximum price.");
      return;
    }
    setError("");
    onPrice(min, max);
  }
  return (
    <div className="result-filter-panel">
      <div className="filters">
        <label className="stock-toggle">
          <input
            type="checkbox"
            checked={localStock}
            onChange={(e) => {
              setLocalStock(e.target.checked);
              onChange("availability", e.target.checked ? "in_stock" : "all");
            }}
          />
          <span className="custom-checkbox">
            {localStock && <Check size={12} />}
          </span>{" "}
          In stock only
        </label>
        <div className="select-wrap">
          <label className="sr-only" htmlFor="binding">
            Filter by binding
          </label>
          <select
            id="binding"
            value={filters.binding}
            onChange={(e) => onChange("format", e.target.value)}
          >
            <option value="">All formats</option>
            {Object.entries(formatLabels).map(([value, label]) => {
              const count = facets?.formats.find(
                (item) => item.value === value,
              )?.count;
              return (
                <option key={value} value={value}>
                  {label}
                  {count === undefined ? "" : ` (${count})`}
                </option>
              );
            })}
          </select>
          <ChevronDown size={13} />
        </div>
        <div className="select-wrap">
          <label className="sr-only" htmlFor="language-filter">
            Filter by language
          </label>
          <select
            id="language-filter"
            value={filters.language ?? "all"}
            onChange={(e) => onChange("language", e.target.value)}
          >
            <option value="all">All languages</option>
            <option value="en">English</option>
            <option value="ur">Urdu</option>
            <option value="other">Other languages</option>
            <option value="unknown">Language not listed</option>
          </select>
          <ChevronDown size={13} />
        </div>
        <div className="select-wrap">
          <label className="sr-only" htmlFor="store-filter">
            Filter by bookstore
          </label>
          <select
            id="store-filter"
            value={filters.store}
            onChange={(e) => onChange("store", e.target.value)}
          >
            <option value="">All bookstores</option>
            {stores.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </div>
        <div className="select-wrap sort-select">
          <label htmlFor="sort">Sort by:</label>
          <select
            id="sort"
            value={filters.sort}
            onChange={(e) => onChange("sort", e.target.value)}
          >
            <option value="relevance">Best match</option>
            <option value="price">Price: low to high (PKR)</option>
            <option value="price_desc">Price: high to low (PKR)</option>
          </select>
          <ChevronDown size={13} />
        </div>
      </div>
      <div className="price-filter-row">
        <form
          className="price-filter-form"
          onSubmit={submit}
          aria-label="Price range"
        >
          <span className="price-range-title">
            Price range <small>PKR</small>
          </span>
          <label>
            <span className="sr-only">Minimum price (PKR)</span>
            <input
              type="number"
              min="0"
              max="100000000"
              step="0.01"
              inputMode="decimal"
              placeholder="Min. price"
              value={min}
              onChange={(e) => setMin(e.target.value)}
              aria-describedby="price-filter-note"
              aria-invalid={!!error}
            />
          </label>
          <span aria-hidden="true">–</span>
          <label>
            <span className="sr-only">Maximum price (PKR)</span>
            <input
              type="number"
              min="0"
              max="100000000"
              step="0.01"
              inputMode="decimal"
              placeholder="Max. price"
              value={max}
              onChange={(e) => setMax(e.target.value)}
              aria-describedby="price-filter-note"
              aria-invalid={!!error}
            />
          </label>
          <button className="button" type="submit">
            Apply price
          </button>
        </form>
        <button className="text-button clear-filters" onClick={onClear}>
          Clear filters
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p id="price-filter-note" className="fine-print filter-explanation">
        Formats use store-provided details. Unlisted formats remain unknown.
        Counts include all returned stock statuses. Price limits exclude missing
        prices and currencies other than PKR; list and “from” prices stay
        labelled.
      </p>
    </div>
  );
}
