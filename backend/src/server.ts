import { createApp } from './app.js';
import { runtime } from './runtime.js';

try {
  const { config, logger, service } = await runtime();
  if (config.SERVICE_ROLE === 'worker') { await service.close(); throw new Error('Use npm run worker for SERVICE_ROLE=worker'); }
  const app = createApp(config, service, logger);
  const server = app.listen(config.PORT, config.HOST, () => logger.info({ port: config.PORT, role: config.SERVICE_ROLE }, 'Backend listening'));
  server.requestTimeout = 30000; server.headersTimeout = 15000;
  let closing = false;
  const shutdown = () => {
    if (closing) return; closing = true; logger.info('Shutting down');
    const deadline = setTimeout(() => process.exit(1), 30000).unref();
    server.close(() => {}); server.closeAllConnections();
    void service.close().then(() => { clearTimeout(deadline); process.exitCode = 0; }).catch(() => process.exit(1));
  };
  server.on('error', () => { logger.error('Could not bind HTTP server'); shutdown(); });
  process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);
} catch (error) { console.error(error instanceof Error ? error.message : 'Startup failed'); process.exitCode = 1; }
