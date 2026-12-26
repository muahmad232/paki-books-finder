import { mkdir, writeFile } from 'node:fs/promises';
import { readConfig } from './config.js';
import { State } from './state.js';
import { StoreHttp } from './http.js';
import { searchStore } from './connectors.js';
import { stores } from './stores.js';
import { SourceError } from './types.js';

const args = process.argv.slice(2),
  quick = args.includes('--quick');
const requested = args
  .find((arg) => arg.startsWith('--stores='))
  ?.slice(9)
  .split(',');
const query = args
  .filter((arg) => !arg.startsWith('--'))
  .join(' ')
  .trim();
if (
  query.length < 2 ||
  requested?.some(
    (id) => !stores.find((store) => store.id === id && store.enabled),
  )
) {
  console.error(
    'Usage: npm run audit:sources -- "Atomic Habits" [--quick] [--stores=readings,liberty]',
  );
  process.exitCode = 1;
} else {
  const config = readConfig();
  if (quick) {
    config.SOURCE_RETRY_WAIT_MS = 0;
    config.PER_STORE_BUDGET_MS = 30000;
  }
  const state = new State(config),
    http = new StoreHttp(config, state),
    report: unknown[] = [];
  try {
    await state.connect();
    const selected = stores
      .filter(
        (store) =>
          store.enabled && (!requested || requested.includes(store.id)),
      )
      .sort((a, b) => (a.priority ?? 50) - (b.priority ?? 50));
    for (let i = 0; i < selected.length; i += 3)
      await Promise.all(
        selected.slice(i, i + 3).map(async (store) => {
          const started = Date.now();
          let result;
          try {
            const offers = await searchStore(store, query, http, config);
            result = {
              storeId: store.id,
              status: offers.length ? 'matched' : 'no_match',
              durationMs: Date.now() - started,
              offers,
            };
          } catch (error) {
            result = {
              storeId: store.id,
              status: error instanceof SourceError ? error.status : 'error',
              durationMs: Date.now() - started,
              message:
                error instanceof SourceError ? error.message : 'Audit failed',
            };
          }
          report.push(result);
          console.log(
            JSON.stringify({
              ...result,
              offers:
                'offers' in result
                  ? result.offers?.map((offer) => ({
                      title: offer.title,
                      availability: offer.availability,
                      url: offer.url,
                    }))
                  : undefined,
            }),
          );
        }),
      );
    await mkdir('artifacts/source-audit', { recursive: true });
    await writeFile(
      'artifacts/source-audit/latest.json',
      JSON.stringify(
        { query, checkedAt: new Date().toISOString(), quick, results: report },
        null,
        2,
      ),
    );
  } finally {
    await state.close();
  }
}
