import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { stores } from '../dist/stores.js';

const reservation = createServer();
reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
const child = spawn(process.execPath, [fileURLToPath(new URL('../dist/server.js', import.meta.url))], {
  cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), LOG_LEVEL: 'silent',
    DATABASE_URL: '', REDIS_URL: '', REQUIRE_DATABASE: 'false', REQUIRE_REDIS: 'false', SERVICE_ROLE: 'standalone', DEFAULT_STORE_IDS: 'bookcorner' },
});
// Drain output without echoing inherited environment/configuration details.
child.stdout.resume(); child.stderr.resume();
const exited = once(child, 'exit');
try {
  const base = `http://127.0.0.1:${port}`; let ready = false;
  for (let n = 0; n < 100; n++) {
    if (child.exitCode !== null) throw new Error('Compiled server exited before readiness');
    try { const response = await fetch(`${base}/health/ready`, { signal: AbortSignal.timeout(1000) }); ready = response.ok; await response.body?.cancel(); if (ready) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'Server did not become ready');
  const live = await fetch(`${base}/health/live`); assert.equal((await live.json()).status, 'ok');
  const registry = await fetch(`${base}/api/v1/stores`), catalog = await registry.json();
  assert.equal(catalog.stores.length, stores.filter(store => !store.retired).length);
  assert.ok(catalog.stores.some(store => store.id === 'kitabx' && store.enabled));
  assert.ok(catalog.stores.some(store => store.id === 'ilmibookhouse' && store.enabled));
  assert.ok(catalog.stores.every(store => store.enabled));
  assert.ok(!catalog.stores.some(store => ['ferozsons', 'paramount', 'booksvilla', 'saeedbookbank', 'darussalam'].includes(store.id)));
  assert.ok(!catalog.stores.some(store => store.id === 'kitabmarkaz-com'));
  const invalid = await fetch(`${base}/api/v1/searches`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'a' }) });
  assert.equal(invalid.status, 400); await invalid.body?.cancel();
  console.log(`Compiled-server smoke passed: startup, readiness, liveness, ${catalog.stores.length}-source public registry and request validation.`);
} finally {
  if (child.exitCode === null) child.kill('SIGTERM');
  await exited;
}
