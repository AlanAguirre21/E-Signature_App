// esign-worker process (PM2 fork, 1 instance): conversion, stamping, sealing, webhooks, schedules.
import { logger } from './lib/logger.js';
import { connectDb } from './db/connect.js';
import { ensureDirs, cleanupTmp } from './storage/files.js';
import { startQueue, stopQueue, JOBS } from './jobs/queue.js';
import { prepareDocument } from './modules/documents/prepare.js';
import { runSignJob } from './modules/signing/service.js';
import { dispatchDue } from './modules/webhooks/service.js';
import { sendReminders, expireSlots, integrityCheck, purgeDeleted } from './jobs/scheduled.js';

await connectDb();
await ensureDirs();

const wrap = (name, fn) => async (job) => {
  const t0 = Date.now();
  try {
    const r = await fn(job.attrs.data || {});
    logger.debug({ job: name, ms: Date.now() - t0, result: r }, 'job done');
  } catch (err) {
    logger.error({ err, job: name }, 'job failed');
    throw err;
  }
};

const agenda = await startQueue({
  process: true,
  define(a) {
    a.define(JOBS.PREPARE, wrap(JOBS.PREPARE, ({ documentId }) => prepareDocument(documentId)), { concurrency: 2, lockLifetime: 5 * 60_000 });
    a.define(JOBS.SIGN, wrap(JOBS.SIGN, (d) => runSignJob(d)), { concurrency: 4, lockLifetime: 5 * 60_000 });
    a.define(JOBS.WEBHOOK_DISPATCH, wrap(JOBS.WEBHOOK_DISPATCH, () => dispatchDue()), { concurrency: 1 });
    a.define(JOBS.REMINDERS, wrap(JOBS.REMINDERS, () => sendReminders()), { concurrency: 1, lockLifetime: 30 * 60_000 });
    a.define(JOBS.EXPIRE, wrap(JOBS.EXPIRE, () => expireSlots()), { concurrency: 1 });
    a.define(JOBS.CLEANUP_TMP, wrap(JOBS.CLEANUP_TMP, () => cleanupTmp()), { concurrency: 1 });
    a.define(JOBS.INTEGRITY, wrap(JOBS.INTEGRITY, () => integrityCheck()), { concurrency: 1, lockLifetime: 60 * 60_000 });
    a.define(JOBS.PURGE, wrap(JOBS.PURGE, () => purgeDeleted()), { concurrency: 1 });
  },
});

// Schedules (spec §28.4), plant time zone.
const tz = { timezone: 'America/Mexico_City' };
await agenda.every('*/30 * * * *', JOBS.REMINDERS, undefined, tz);
await agenda.every('*/15 * * * *', JOBS.EXPIRE, undefined, tz);
await agenda.every('* * * * *', JOBS.WEBHOOK_DISPATCH, undefined, tz);
await agenda.every('0 * * * *', JOBS.CLEANUP_TMP, undefined, tz);
await agenda.every('30 2 * * *', JOBS.INTEGRITY, undefined, tz);
await agenda.every('0 3 * * *', JOBS.PURGE, undefined, tz);

logger.info('esign-worker started');

async function shutdown(signal) {
  logger.info({ signal }, 'esign-worker shutting down (letting running jobs finish)');
  await stopQueue().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
