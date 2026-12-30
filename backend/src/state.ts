import { Redis } from 'ioredis';
import type { Config } from './config.js';
import type { SearchJob, SourceResult } from './types.js';

export class State {
  readonly redis: Redis | null;
  private memory = new Map<string, { value: string; expires: number }>();
  private cleanup: NodeJS.Timeout;
  constructor(private config: Config) {
    this.redis = config.REDIS_URL ? new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1,
      enableOfflineQueue: false, connectTimeout: 5000, retryStrategy: times => Math.min(times * 500, 5000) }) : null;
    this.redis?.on('error', () => { /* Health endpoints report unavailable; never log connection URLs. */ });
    this.cleanup = setInterval(() => {
      for (const [key, item] of this.memory) if (item.expires <= Date.now()) this.memory.delete(key);
    }, 60000).unref();
  }
  key(key: string) { return `${this.config.REDIS_PREFIX}:${key}`; }
  async connect() { if (this.redis) await this.redis.connect(); }
  async exists(key: string) {
    if (this.redis) return await this.redis.exists(this.key(key)) === 1;
    const item = this.memory.get(this.key(key));
    return !!item && item.expires > Date.now();
  }
  async extend(key: string, token: string, milliseconds: number) {
    const name = this.key(key), value = JSON.stringify(token);
    if (this.redis) return Number(await this.redis.eval("if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('pexpire',KEYS[1],ARGV[2]) else return 0 end", 1, name, value, milliseconds)) === 1;
    const item = this.memory.get(name);
    if (!item || item.expires <= Date.now() || item.value !== value) return false;
    item.expires = Date.now() + milliseconds; return true;
  }
  async get<T>(key: string): Promise<T | null> {
    const name = this.key(key);
    if (this.redis) {
      const raw = await this.redis.get(name); if (!raw) return null;
      if (key.startsWith('job:')) {
        const job = JSON.parse(raw) as SearchJob;
        const results = await this.redis.hgetall(`${name}:results`);
        job.sources = job.sources.map(source => results[source.storeId] ? JSON.parse(results[source.storeId]!) as SourceResult : source);
        if (job.sources.every(source => source.status !== 'pending')) job.state = 'completed';
        return job as T;
      }
      return JSON.parse(raw) as T;
    }
    const item = this.memory.get(name);
    if (!item || item.expires <= Date.now()) { this.memory.delete(name); return null; }
    return JSON.parse(item.value) as T;
  }
  async put(key: string, value: unknown, seconds: number) {
    const name = this.key(key), raw = JSON.stringify(value);
    if (this.redis) { await this.redis.set(name, raw, 'EX', seconds); return; }
    if (this.memory.size >= 10000 && !this.memory.has(name)) this.memory.delete(this.memory.keys().next().value!);
    this.memory.set(name, { value: raw, expires: Date.now() + seconds * 1000 });
  }
  async claim(key: string, token: string, milliseconds: number): Promise<boolean> {
    if (this.redis) return await this.redis.set(this.key(key), JSON.stringify(token), 'PX', milliseconds, 'NX') === 'OK';
    // No await between read and write: atomic within the single-process fallback.
    const name = this.key(key), item = this.memory.get(name);
    if (item && item.expires > Date.now()) return false;
    this.memory.set(name, { value: JSON.stringify(token), expires: Date.now() + milliseconds });
    return true;
  }
  async release(key: string, token: string) {
    const name = this.key(key), value = JSON.stringify(token);
    if (this.redis) { await this.redis.eval("if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end", 1, name, value); return; }
    if (this.memory.get(name)?.value === value) this.memory.delete(name);
  }
  async finish(jobId: string, result: SourceResult): Promise<void> {
    const key = this.key(`job:${jobId}`);
    if (this.redis) {
      // Store original JSON strings: Lua cjson would turn empty offer arrays into objects.
      await this.redis.eval(`
        local ttl=redis.call('pttl',KEYS[1]); if ttl<=0 then return 0 end
        redis.call('hsetnx',KEYS[2],ARGV[1],ARGV[2]); redis.call('pexpire',KEYS[2],ttl); return 1
      `, 2, key, `${key}:results`, result.storeId, JSON.stringify(result));
      return;
    }
    const item = this.memory.get(key);
    if (!item || item.expires <= Date.now()) return;
    const job = JSON.parse(item.value) as SearchJob;
    job.sources = job.sources.map(s => s.storeId === result.storeId && s.status === 'pending' ? result : s);
    if (job.sources.every(s => s.status !== 'pending')) job.state = 'completed';
    item.value = JSON.stringify(job);
  }
  async healthy() { return this.redis ? await this.redis.ping() === 'PONG' : true; }
  async close() { clearInterval(this.cleanup); if (this.redis) this.redis.disconnect(); }
}
