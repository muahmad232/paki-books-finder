BEGIN;
SELECT pg_advisory_xact_lock(728194032);
CREATE SCHEMA IF NOT EXISTS pakistanbooks;
CREATE TABLE IF NOT EXISTS pakistanbooks.schema_migrations (
  version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pakistanbooks.stores (
  id text PRIMARY KEY, name text NOT NULL, origin text NOT NULL UNIQUE,
  connector text NOT NULL, enabled boolean NOT NULL, verification text NOT NULL,
  note text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pakistanbooks.listings (
  id text PRIMARY KEY, store_id text NOT NULL REFERENCES pakistanbooks.stores(id),
  url text NOT NULL, title text NOT NULL, author text, isbn text, language text,
  binding text, publisher text, image_url text, price numeric(14,2), currency text,
  availability text NOT NULL CHECK (availability IN ('in_stock','out_of_stock','preorder','backorder','print_on_demand','unknown')),
  availability_evidence text, checked_at timestamptz NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}', UNIQUE (store_id, url)
);
CREATE INDEX IF NOT EXISTS listings_isbn_idx ON pakistanbooks.listings(isbn) WHERE isbn IS NOT NULL;
CREATE INDEX IF NOT EXISTS listings_store_checked_idx ON pakistanbooks.listings(store_id, checked_at DESC);
CREATE TABLE IF NOT EXISTS pakistanbooks.source_checks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  search_id uuid NOT NULL, store_id text NOT NULL REFERENCES pakistanbooks.stores(id),
  query text NOT NULL, status text NOT NULL, duration_ms integer NOT NULL,
  result_count integer NOT NULL, checked_at timestamptz NOT NULL, message text,
  UNIQUE(search_id, store_id)
);
CREATE INDEX IF NOT EXISTS source_checks_time_idx ON pakistanbooks.source_checks(checked_at);
INSERT INTO pakistanbooks.schema_migrations(version) VALUES (1) ON CONFLICT DO NOTHING;
COMMIT;
