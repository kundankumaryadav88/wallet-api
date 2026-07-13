import fs from 'fs';
import path from 'path';
import { loadConfig } from './config';
import { createLogger } from './logger';
import { SqliteWalletStore } from './db/store';
import { createCounters } from './metrics';
import { WalletService } from './services/wallet.service';
import { createApp } from './app';

function main(): void {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);

  if (config.DB_PATH !== ':memory:') {
    fs.mkdirSync(path.dirname(config.DB_PATH), { recursive: true });
  }

  const store = new SqliteWalletStore(config.DB_PATH);
  const counters = createCounters();
  const service = new WalletService(store, counters);
  const app = createApp({ service, counters, store, logger });

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT }, 'wallet-api listening');
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    server.close(() => {
      store.close();
      logger.info('shutdown complete');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main();
