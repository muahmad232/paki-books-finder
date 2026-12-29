import { load } from 'cheerio';
import type { Config } from './config.js';
import { StoreHttp } from './http.js';
import { matchScore, safePublicUrl } from './normalize.js';
import { productUrl } from './product-urls.js';
import { searchCandidates } from './parser.js';
import { SourceError, type Store } from './types.js';

interface CatalogEntry {
  url: string;
  title: string;
}
const recoverable = (error: unknown) =>
  error instanceof SourceError &&
  ((['unsupported', 'robots_denied'].includes(error.status) &&
    !/challenge/i.test(error.message)) ||
    /HTTP (?:404|410)\b/.test(error.message));

export async function categoryCandidates(
  store: Store,
  query: string,
  http: StoreHttp,
  config: Config,
  signal: AbortSignal,
): Promise<string[]> {
  const found = new Set<string>();
  for (const path of (store.categoryPaths ?? []).slice(
    0,
    config.SITEMAP_MAX_SHARDS,
  )) {
    const url = safePublicUrl(path, store.origin);
    if (!url) continue;
    try {
      const html = await http.html(store, url, signal),
        $ = load(html);
      const cards = $('.product_card,.product-item,.product-item-info');
      if (!cards.length) continue;
      const scoped = `<main>${cards
        .toArray()
        .map((card) => $.html(card))
        .join('')}</main>`;
      for (const candidate of searchCandidates(
        scoped,
        store,
        query,
        config.MAX_CANDIDATES_PER_STORE,
        false,
      ).urls)
        found.add(candidate);
    } catch (error) {
      if (!recoverable(error)) throw error;
    }
    if (found.size >= config.MAX_CANDIDATES_PER_STORE) break;
  }
  if (!found.size)
    throw new SourceError(
      'unsupported',
      'No candidates in bounded public category pages; full catalogue was not searched',
    );
  return [...found].slice(0, config.MAX_CANDIDATES_PER_STORE);
}

export async function sitemapCandidates(
  store: Store,
  query: string,
  http: StoreHttp,
  config: Config,
  signal: AbortSignal,
): Promise<string[]> {
  const entries = await http.memo<CatalogEntry[]>(
    `sitemap-index:v2:${store.id}`,
    config.SITEMAP_CACHE_SECONDS,
    async () => {
      const advertised =
        typeof http.sitemaps === 'function'
          ? await http.sitemaps(store, signal)
          : [];
      const roots = [
        ...new Set(
          [
            ...(store.sitemapPaths ?? []).map((path) =>
              safePublicUrl(path, store.origin),
            ),
            ...advertised,
            `${store.origin}/sitemap.xml`,
            `${store.origin}/sitemap_index.xml`,
            `${store.origin}/wp-sitemap.xml`,
          ].filter((url): url is string => !!url),
        ),
      ];
      const visited = new Set<string>(),
        found = new Map<string, CatalogEntry>();
      // Root fallbacks are bounded separately from nested sitemap/shard traversal.
      let remaining = config.SITEMAP_MAX_SHARDS;
      async function inspect(url: string, nested = false): Promise<void> {
        if (
          visited.has(url) ||
          (nested && remaining <= 0) ||
          found.size >= 20000
        )
          return;
        visited.add(url);
        if (nested) remaining--;
        let xml: string;
        try {
          xml = await http.html(store, url, signal);
        } catch (error) {
          if (recoverable(error)) return;
          throw error;
        }
        if (!/<(?:urlset|sitemapindex)\b/i.test(xml)) return;
        const $ = load(xml, { xml: true });
        $('url').each((_i, node) => {
          if (found.size >= 20000) return;
          const item = $(node),
            candidate = productUrl(
              item.children('loc').first().text().trim(),
              store,
            );
          if (!candidate) return;
          let slug: string;
          try {
            slug = decodeURIComponent(
              new URL(candidate).pathname.split('/').filter(Boolean).at(-1) ??
                '',
            );
          } catch {
            return;
          }
          // Image titles are often SKU/cover filenames, not book titles. Retain the URL title too.
          const title =
            `${slug.replace(/[-_]/g, ' ')} ${item.find('image\\:title,title').first().text().trim()}`.trim();
          found.set(candidate, { url: candidate, title });
        });
        const shards = $('sitemap > loc')
          .map((_i, node) => safePublicUrl($(node).text().trim(), store.origin))
          .get()
          .filter(
            (url) =>
              !/agentic|blog|post-sitemap|page-sitemap|categor|author|tag/i.test(
                new URL(url).pathname,
              ),
          )
          .sort(
            (a, b) =>
              Number(/product|book/i.test(new URL(b).pathname)) -
              Number(/product|book/i.test(new URL(a).pathname)),
          );
        for (const shard of shards) {
          if (remaining <= 0) break;
          await inspect(shard, true);
        }
      }
      for (const root of roots.slice(0, 4)) {
        await inspect(root);
        if (found.size) break;
      }
      if (!found.size)
        throw new SourceError(
          'unsupported',
          'Public sitemaps contain no recognized products in the bounded traversal',
        );
      return [...found.values()];
    },
  );
  const matches = entries
    .map((entry) => ({
      ...entry,
      score: matchScore(query, entry.title, null, null),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.title.length - b.title.length)
    .slice(0, config.MAX_CANDIDATES_PER_STORE)
    .map((entry) => entry.url);
  if (!matches.length)
    throw new SourceError(
      'unsupported',
      'No candidates in the bounded public sitemap index; full catalogue was not searched',
    );
  return matches;
}
