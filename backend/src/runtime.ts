import { pino } from 'pino';
import { readConfig } from './config.js';
import { Database } from './database.js';
import { State } from './state.js';
import { SearchService } from './search.js';

export async function runtime() {
  const config = readConfig();
  const logger = pino({ level: config.LOG_LEVEL, redact: ['password', 'DATABASE_URL', 'REDIS_URL', 'ADMIN_API_KEY'] });
  const service = new SearchService(config, new State(config), new Database(config), logger);
  try { await service.initialize(); }
  catch { await service.close().catch(() => {}); throw new Error('Startup failed. Check database/Redis connectivity and run database migrations. Credentials were not logged.'); }
  if (!config.DATABASE_URL || !config.REDIS_URL) logger.warn('Local/degraded mode: database and/or Redis is not configured. In-memory jobs disappear on restart.');
  if (config.CRAWLER_USER_AGENT.includes('replace-me')) logger.warn('Replace the crawler contact in CRAWLER_USER_AGENT before public deployment.');
  return { config, logger, service };
}
