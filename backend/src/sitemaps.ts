import { load } from 'cheerio';
import type { Config } from './config.js';
import { StoreHttp } from './http.js';
import { matchScore, safePublicUrl } from './normalize.js';
import { SourceError, type Store } from './types.js';

interface CatalogEntry {
  url: string;
  title: string;
}
export async function sitemapCandidates(
  store: Store,
  query: string,
  http: StoreHttp,
  config: Config,
  signal: AbortSignal,
): Promise<string[]> {
  const entries = await http.memo<CatalogEntry[]>(
    `sitemap-index:${store.id}`,
    config.SITEMAP_CACHE_SECONDS,
    async () => {
      const root = await http.html(
        store,
        `${store.origin}/sitemap.xml`,
        signal,
      );
      const $ = load(root, { xml: true });
      const shards = $('sitemap > loc')
        .map((_i, e) => $(e).text().trim())
        .get()
        .filter((url) => /product|book/i.test(url))
        .slice(0, config.SITEMAP_MAX_SHARDS);
      const documents = shards.length ? [] : [root];
      for (const shard of shards) {
        const url = safePublicUrl(shard, store.origin);
        if (url) documents.push(await http.html(store, url, signal));
      }
      const found: CatalogEntry[] = [];
      for (const xml of documents) {
        const doc = load(xml, { xml: true });
        doc('url').each((_i, node) => {
          const item = doc(node),
            url = safePublicUrl(
              item.children('loc').first().text(),
              store.origin,
            );
          if (
            !url ||
            !/\/(?:products?|book)\/[^/]+\/?$|\.html$/i.test(
              new URL(url).pathname,
            )
          )
            return;
          let slug: string;
          try {
            slug = decodeURIComponent(
              new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '',
            );
          } catch {
            return;
          }
          const title =
            item.find('image\\:title,title').first().text() ||
            slug.replace(/[-_]/g, ' ');
          found.push({ url, title });
        });
      }
      if (!found.length)
        throw new SourceError(
          'unsupported',
          'Public sitemap has no recognized product entries',
        );
      return found.slice(0, 20000);
    },
  );
  const matches = entries
    .map((item) => ({
      ...item,
      score: matchScore(query, item.title, null, null),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.title.length - b.title.length)
    .slice(0, config.MAX_CANDIDATES_PER_STORE)
    .map((item) => item.url);
  if (!matches.length)
    throw new SourceError(
      'unsupported',
      'No candidates in the bounded public sitemap index; full catalogue was not searched',
    );
  return matches;
}
