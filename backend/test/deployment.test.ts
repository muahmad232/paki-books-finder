import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { pino } from 'pino';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { State } from '../src/state.js';
import { Database } from '../src/database.js';
import { SearchService } from '../src/search.js';

test('cross-origin deployment permits only configured Vercel origins and JSON preflight', async () => {
  const config = readConfig({ NODE_ENV: 'test', CORS_ORIGINS: 'https://kitabkhoj.vercel.app', TRUST_PROXY: '1' });
  const logger = pino({ level: 'silent' });
  const service = new SearchService(config, new State(config), new Database(config), logger, async () => []);
  await service.initialize();
  try {
    const app = createApp(config, service, logger);
    const allowed = await request(app).get('/api/v1/stores').set('Origin', 'https://kitabkhoj.vercel.app');
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers['access-control-allow-origin'], 'https://kitabkhoj.vercel.app');
    const blocked = await request(app).get('/api/v1/stores').set('Origin', 'https://unrelated.vercel.app');
    assert.equal(blocked.headers['access-control-allow-origin'], undefined);
    const preflight = await request(app).options('/api/v1/searches')
      .set('Origin', 'https://kitabkhoj.vercel.app').set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers['access-control-allow-methods'], /POST/);
    assert.match(preflight.headers['access-control-allow-headers'], /Content-Type/i);
  } finally { await service.close(); }
});

test('one trusted ingress hop separates rate limits and ignores spoofed leftmost addresses', async () => {
  const config = readConfig({ NODE_ENV: 'test', TRUST_PROXY: '1', RATE_LIMIT_MAX: '2' });
  const logger = pino({ level: 'silent' });
  const service = new SearchService(config, new State(config), new Database(config), logger, async () => []);
  await service.initialize();
  try {
    const app = createApp(config, service, logger);
    for (const address of ['192.0.2.1, 198.51.100.1', '192.0.2.2, 198.51.100.1']) {
      assert.equal((await request(app).post('/api/v1/searches').set('X-Forwarded-For', address).send({ query: 'a' })).status, 400);
    }
    assert.equal((await request(app).post('/api/v1/searches').set('X-Forwarded-For', '192.0.2.3, 198.51.100.1').send({ query: 'a' })).status, 429);
    assert.equal((await request(app).post('/api/v1/searches').set('X-Forwarded-For', '198.51.100.2').send({ query: 'a' })).status, 400);
  } finally { await service.close(); }
});
