import type { Config } from './config.js';
export class SnapshotLimitError extends Error {}

// RSS includes the V8 heap AND native allocations (HTML parsing, TLS, buffers).
// A soft gate is backpressure, not an OS-level memory guarantee.
export class Resources {
  constructor(private config: Config, private sample = () => process.memoryUsage().rss, private heap = () => process.memoryUsage().heapUsed) {}
  get rssMB() { return Math.ceil(this.sample() / 1048576); }
  get heapMB() { return Math.ceil(this.heap() / 1048576); }
  get pressured() { return this.sample() >= this.config.MEMORY_SOFT_LIMIT_MB * 1048576 || this.heap() >= this.config.HEAP_SOFT_LIMIT_MB * 1048576; }
  assertAvailable() { if (this.pressured) throw new Error('Service memory pressure; retry shortly'); }
}
