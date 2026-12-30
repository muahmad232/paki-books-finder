import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Config } from './config.js';
import { State } from './state.js';
import { parseRobots, robotsAllows } from './robots.js';
import { SourceError, type Store } from './types.js';
import { safePublicUrl } from './normalize.js';
import { Resources } from './resources.js';

type Policy = ReturnType<typeof parseRobots>;
export class StoreHttp {
  private loading = new Map<string, Promise<unknown>>();
  constructor(private config: Config, private state: State) {}
  async memo<T>(key: string, seconds: number, loader: () => Promise<T>): Promise<T> {
    const cached = await this.state.get<T>(key); if (cached) return cached;
    const existing = this.loading.get(key); if (existing) return existing as Promise<T>;
    const pending = loader().then(async value => { await this.state.put(key, value, seconds); return value; }).finally(() => this.loading.delete(key));
    this.loading.set(key,pending); return pending;
  }
  async html(store: Store, target: string, signal: AbortSignal): Promise<string> {
    return this.content(store, target, signal, false);
  }
  async json(store: Store, target: string, signal: AbortSignal): Promise<unknown> {
    const body = await this.content(store, target, signal, true);
    try { return JSON.parse(body); }
    catch { throw new SourceError('unsupported', 'Public storefront returned invalid JSON'); }
  }
  /** The sole supported POST is the observed, read-only Daastan catalogue search. */
  async postSearch(store: Store, query: string, signal: AbortSignal): Promise<string> {
    if (store.connector !== 'daastan' || store.origin !== 'https://daastan.com')
      throw new SourceError('unsupported', 'No read-only POST search configured for this source');
    return this.content(store, `${store.origin}/bin/ajax.php`, signal, false, new URLSearchParams({ action: 'search', q: query }).toString());
  }
  async sitemaps(store: Store, signal: AbortSignal): Promise<string[]> {
    const policy = await this.policy(store, signal);
    return (policy.sitemaps ?? []).map(url => safePublicUrl(url, store.origin)).filter((url): url is string => !!url);
  }
  private async policy(store: Store, signal: AbortSignal): Promise<Policy> {
    let policy = await this.state.get<Policy>(`robots:${store.id}`);
    if (!policy) {
      const robots = await this.request(store, `${store.origin}/robots.txt`, signal, true, 0);
      policy = parseRobots(robots, this.config.CRAWLER_USER_AGENT);
      await this.state.put(`robots:${store.id}`, policy, 21600);
    }
    return policy;
  }
  private async content(store: Store, target: string, signal: AbortSignal, json: boolean, form?: string): Promise<string> {
    const safe = safePublicUrl(target, store.origin);
    if (!safe) throw new SourceError('unsupported', 'Off-origin or invalid source URL rejected');
    const policy = await this.policy(store, signal);
    if (!robotsAllows(policy, new URL(safe))) throw new SourceError('robots_denied', 'Source robots.txt excludes this route');
    for (let attempt = 0; ; attempt++) {
      try { return await this.request(store, safe, signal, false, policy.delay, policy, json, form); }
      catch (error) {
        const wait = error instanceof SourceError && error.status === 'rate_limited' && error.retryAt ? Date.parse(error.retryAt) - Date.now() : NaN;
        if (attempt || !Number.isFinite(wait) || wait < 0 || wait > this.config.SOURCE_RETRY_WAIT_MS || signal.aborted) throw error;
        try { await delay(wait + 100, undefined, { signal }); }
        catch { throw error; }
      }
    }
  }
  private async request(store: Store, url: string, signal: AbortSignal, robots: boolean, crawlDelay: number, policy?: Policy, json = false, form?: string): Promise<string> {
    if (new Resources(this.config).pressured) throw new SourceError('error', 'Server memory pressure; source was not fetched. Retry later.');
    const token = randomUUID(), lockKey = `domain-lock:${store.id}`;
    // Waiting for another request/crawl delay must not consume the socket timeout.
    let activeSignal = signal;
    let acquired = false;
    try {
      while (!acquired) {
        activeSignal.throwIfAborted();
        const cooldown = await this.state.get<number>(`cooldown:${store.id}`);
        if (cooldown && cooldown > Date.now()) throw new SourceError('rate_limited', 'Source is cooling down after HTTP 429', new Date(cooldown).toISOString());
        acquired = await this.state.claim(lockKey, token, this.config.HTTP_TIMEOUT_MS + Math.max(this.config.DOMAIN_INTERVAL_MS, crawlDelay) + 5000);
        if (!acquired) await delay(150, undefined, { signal: activeSignal });
      }
      const next = await this.state.get<number>(`next:${store.id}`);
      if (next && next > Date.now()) await delay(next - Date.now(), undefined, { signal: activeSignal });
      activeSignal = AbortSignal.any([signal, AbortSignal.timeout(this.config.HTTP_TIMEOUT_MS)]);
      let target = url;
      for (let redirects = 0; redirects <= 3; redirects++) {
        if (policy && !robotsAllows(policy, new URL(target))) throw new SourceError('robots_denied', 'Redirect destination excluded by robots.txt');
        const response = await fetch(target, { signal: activeSignal, redirect: 'manual', ...(form === undefined ? {} : { method: 'POST', body: form }), headers: {
          'user-agent': this.config.CRAWLER_USER_AGENT,
          accept: json ? 'application/json,text/plain;q=0.8' : 'text/html,application/xhtml+xml,text/plain;q=0.8',
          'accept-language': 'en,ur;q=0.8',
          ...(form === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded' }),
        } });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          if (form !== undefined) {
            await response.body?.cancel();
            throw new SourceError('unsupported', 'Read-only POST search redirected; source needs review');
          }
          let location = response.headers.get('location');
          // Some retailers emit http:// canonical redirects even for HTTPS requests.
          // Upgrade on the SAME host before validation; never send plaintext requests.
          if (location) {
            try {
              const candidate = new URL(location, target), origin = new URL(store.origin);
              if (candidate.protocol === 'http:' && origin.protocol === 'https:' && candidate.host === origin.host) candidate.protocol = 'https:';
              location = candidate.href;
            } catch { location = null; }
          }
          const redirect = safePublicUrl(location, target);
          await response.body?.cancel();
          if (!redirect || new URL(redirect).origin !== store.origin || redirects === 3) throw new SourceError('unsupported', 'Off-origin or excessive redirect; review source configuration');
          target = redirect; continue;
        }
        if (response.status === 429) {
          const retry = response.headers.get('retry-after');
          const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : retry ? (Date.parse(retry) - Date.now()) / 1000 : 60;
          const wait = Math.max(60, Number.isFinite(seconds) ? seconds : 60);
          const until = Date.now() + wait * 1000;
          await this.state.put(`cooldown:${store.id}`, until, Math.ceil(wait));
          await response.body?.cancel();
          throw new SourceError('rate_limited', 'Source returned HTTP 429; retry cooldown recorded', new Date(until).toISOString());
        }
        if (robots && [404, 410].includes(response.status)) { await response.body?.cancel(); return ''; }
        if (!response.ok) { await response.body?.cancel(); throw new SourceError(response.status === 403 && robots ? 'robots_denied' : 'error', `Source returned HTTP ${response.status}`); }
        const kind = response.headers.get('content-type') ?? '';
        if (!/text\/|application\/(?:xhtml\+xml|xml|json)/i.test(kind)) { await response.body?.cancel(); throw new SourceError('unsupported', 'Unexpected source content type'); }
        const reader = response.body?.getReader(); if (!reader) throw new SourceError('error', 'Empty source response');
        const chunks: Uint8Array[] = []; let bytes = 0;
        while (true) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength;
          if (bytes > this.config.HTTP_MAX_BYTES) { await reader.cancel(); throw new SourceError('unsupported', 'Source response exceeds configured byte limit'); } chunks.push(value); }
        const html = Buffer.concat(chunks).toString('utf8');
        // Dense markup can have a much larger DOM than its byte size suggests.
        // Bound it before handing it to Cheerio/XML parsers.
        if (!json) {
          const tags = /<[a-z][\w:-]*(?=[\s/>])/gi; let count = 0;
          while (tags.exec(html)) if (++count > this.config.HTTP_MAX_MARKUP_TAGS)
            throw new SourceError('unsupported', 'Source markup exceeds the safe DOM size limit');
        }
        if (new Resources(this.config).pressured) throw new SourceError('error', 'Server memory pressure; source was not parsed. Retry later.');
        if (/<title[^>]*>\s*(?:just a moment|access denied|attention required)/i.test(html) || /cf-chl-widget|id=["']challenge-running/i.test(html)) throw new SourceError('unsupported', 'Source returned an access challenge; no bypass attempted');
        return html;
      }
      throw new SourceError('error', 'Redirect failed');
    } catch (error) {
      if (error instanceof SourceError) throw error;
      if (activeSignal.aborted) throw new SourceError('timeout', 'Source request or search budget exceeded');
      throw new SourceError('error', 'Source network request failed');
    } finally {
      if (acquired) {
        await this.state.put(`next:${store.id}`, Date.now() + Math.max(this.config.DOMAIN_INTERVAL_MS, crawlDelay), Math.ceil(Math.max(this.config.DOMAIN_INTERVAL_MS, crawlDelay) / 1000) + 1);
        await this.state.release(lockKey, token);
      }
    }
  }
}
