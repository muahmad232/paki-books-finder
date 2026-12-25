import { runtime } from './runtime.js';

process.env.SERVICE_ROLE = 'worker';
try {
  const { logger, service } = await runtime(); logger.info('Search worker ready');
  let closing = false;
  const shutdown = () => {
    if (closing) return; closing = true;
    const deadline = setTimeout(() => process.exit(1), 30000).unref();
    void service.close().then(() => { clearTimeout(deadline); process.exitCode = 0; }).catch(() => process.exit(1));
  };
  process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);
} catch (error) { console.error(error instanceof Error ? error.message : 'Worker startup failed'); process.exitCode = 1; }
