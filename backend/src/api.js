// esign-api process (PM2 cluster). Serves HTTP(S); long work goes to the worker through the queue.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { config } from './config/index.js';
import { logger } from './lib/logger.js';
import { connectDb } from './db/connect.js';
import { ensureDirs } from './storage/files.js';
import { createApp } from './app.js';
import { startQueue, stopQueue } from './jobs/queue.js';
import { ensureSystemAdmin } from './modules/auth/systemAdmin.js';

await connectDb();
await ensureDirs();
await ensureSystemAdmin({ log: logger }); // keeps "Administrador Control" in line with .env
await startQueue({ process: false }); // enqueue only

const app = createApp();
const server =
  config.tls.certPath && config.tls.keyPath
    ? https.createServer({ cert: fs.readFileSync(config.tls.certPath), key: fs.readFileSync(config.tls.keyPath), minVersion: 'TLSv1.2' }, app)
    : http.createServer(app);

server.listen(config.port, () => {
  logger.info({ port: config.port, tls: server instanceof https.Server }, 'esign-api listening');
});

async function shutdown(signal) {
  logger.info({ signal }, 'esign-api shutting down');
  server.close();
  await stopQueue().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
