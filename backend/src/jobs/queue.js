// MongoDB-backed job queue (spec D23) on agenda 6. The API only enqueues; the worker defines and runs jobs.
import { Agenda } from 'agenda';
import { MongoBackend } from '@agendajs/mongo-backend';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

let agenda = null;

export const JOBS = {
  PREPARE: 'prepare-document',
  SIGN: 'sign-document',
  WEBHOOK_DISPATCH: 'webhook-dispatch',
  NOTIFY: 'notify',
  REMINDERS: 'reminders',
  EXPIRE: 'expire-slots',
  CLEANUP_TMP: 'cleanup-tmp',
  INTEGRITY: 'integrity-check',
  PURGE: 'purge-deleted',
  KEY_EXPIRY: 'api-key-expiry',
};

export async function startQueue({ process: processJobs, define } = {}) {
  agenda = new Agenda({
    name: processJobs ? `esign-worker-${process.pid}` : `esign-api-${process.pid}`,
    backend: new MongoBackend({ address: config.mongoUri, collection: 'agendaJobs' }),
    processEvery: processJobs ? '2 seconds' : '1 hour',
    maxConcurrency: config.worker.concurrency * 2,
    defaultConcurrency: config.worker.concurrency,
    defaultLockLifetime: 5 * 60_000,
  });
  agenda.on('error', (err) => logger.error({ err }, 'agenda error'));
  if (define) define(agenda);
  if (processJobs) await agenda.start();
  else await agenda.ready;
  return agenda;
}

export async function stopQueue() {
  if (agenda) await agenda.stop();
}

/** Enqueue a job for immediate processing. */
export async function enqueue(name, data) {
  if (!agenda) throw new Error('Queue not started');
  return agenda.now(name, data);
}

export const getAgenda = () => agenda;
