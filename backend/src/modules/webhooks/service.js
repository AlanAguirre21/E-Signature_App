// Webhooks to calling apps (spec §20): HMAC-signed, retried, in order per document.
import crypto from 'node:crypto';
import { App, Document, DocumentVersion, WebhookDelivery } from '../../db/models.js';
import { decrypt, hmacSha256 } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { readFile } from '../../storage/files.js';
import { enqueue, JOBS } from '../../jobs/queue.js';
import { notifyAdmins } from '../../notifications/events.js';
import { downloadFilename } from '../documents/format.js';

const RETRY_MINUTES = [1, 5, 30, 120, 360, 1440];
const PUSH_FILE_MAX = 10 * 1024 * 1024;

export function documentPayload(doc, latest) {
  return {
    documentId: String(doc._id),
    code: doc.code,
    externalRef: doc.source?.externalRef || null,
    status: doc.status,
    currentVersion: doc.currentVersion,
    latestSha256: latest?.sha256 || null,
    fileUrl: doc.currentVersion ? `/api/v1/documents/${doc._id}/versions/${doc.currentVersion}/file` : null,
  };
}

/**
 * Record a webhook event for the app that created the document (no-op for portal documents).
 * @param {object} doc     Document (lean or hydrated)
 * @param {string} event   e.g. 'signature.completed'
 * @param {object} extra   merged into the payload (e.g. { signature: {...} })
 */
export async function emitWebhook(doc, event, extra = {}) {
  if (doc.source?.kind !== 'api' || !doc.source.appId) return null;
  const app = await App.findById(doc.source.appId).lean();
  if (!app?.active || !app.webhookUrl) return null;
  const fresh = await Document.findById(doc._id).lean();
  const latest = fresh?.currentVersion ? await DocumentVersion.findOne({ documentId: doc._id, number: fresh.currentVersion }).lean() : null;
  const deliveryId = crypto.randomUUID();
  const payload = { event, deliveryId, occurredAt: new Date().toISOString(), document: documentPayload(fresh || doc, latest), ...extra };
  const d = await WebhookDelivery.create({ appId: app._id, documentId: doc._id, deliveryId, event, payload, nextRetryAt: new Date() });
  await enqueue(JOBS.WEBHOOK_DISPATCH, {}).catch((err) => logger.warn({ err }, 'could not enqueue webhook dispatch'));
  return d;
}

/** Sign a body exactly as receivers verify it (spec §20.3). */
export function signWebhook(secret, timestamp, rawBody) {
  return `sha256=${hmacSha256(secret, `${timestamp}.${rawBody}`)}`;
}

async function withPushedFile(app, delivery) {
  const payload = { ...delivery.payload };
  if (!app.pushFileInWebhook || !['document.completed', 'signature.completed'].includes(delivery.event)) return payload;
  const v = await DocumentVersion.findOne({ documentId: delivery.documentId, number: payload.document?.currentVersion }).lean();
  const doc = await Document.findById(delivery.documentId).lean();
  if (!v || !doc || v.sizeBytes > PUSH_FILE_MAX || doc.status === 'purged') return payload;
  const bytes = await readFile(v.path).catch(() => null);
  if (!bytes) return payload;
  payload.file = { filename: downloadFilename(doc, v.number), contentBase64: bytes.toString('base64'), sha256: v.sha256 };
  return payload;
}

/** Attempt one delivery. Returns the updated delivery. */
export async function attemptDelivery(delivery) {
  const app = await App.findById(delivery.appId).lean();
  if (!app || !app.webhookUrl) {
    return WebhookDelivery.findByIdAndUpdate(delivery._id, { $set: { state: 'failed', lastError: 'App has no webhook URL' } }, { returnDocument: 'after' });
  }
  const body = JSON.stringify(await withPushedFile(app, delivery));
  const ts = Math.floor(Date.now() / 1000);
  let status = null;
  let error = null;
  try {
    const res = await fetch(app.webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'esign-webhooks/1.0',
        'X-ESig-Event': delivery.event,
        'X-ESig-Delivery': delivery.deliveryId,
        'X-ESig-Timestamp': String(ts),
        'X-ESig-Signature': signWebhook(decrypt(app.webhookSecret), ts, body),
      },
      body,
      signal: AbortSignal.timeout(10_000),
      redirect: 'manual',
    });
    status = res.status;
    if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
  } catch (err) {
    error = err.name === 'TimeoutError' ? 'Timeout (10 s)' : String(err.message || err).slice(0, 300);
  }

  const attempts = delivery.attempts + 1;
  if (!error) {
    return WebhookDelivery.findByIdAndUpdate(
      delivery._id,
      { $set: { state: 'delivered', attempts, lastStatus: status, lastError: null, nextRetryAt: null } },
      { returnDocument: 'after' },
    );
  }
  const retryIn = RETRY_MINUTES[attempts - 1];
  if (retryIn === undefined) {
    const failed = await WebhookDelivery.findByIdAndUpdate(
      delivery._id,
      { $set: { state: 'failed', attempts, lastStatus: status, lastError: error, nextRetryAt: null } },
      { returnDocument: 'after' },
    );
    await notifyAdmins('admin_alert', { message: `El webhook ${delivery.event} para la app ${app.name} falló definitivamente (${error}).` });
    return failed;
  }
  return WebhookDelivery.findByIdAndUpdate(
    delivery._id,
    { $set: { attempts, lastStatus: status, lastError: error, nextRetryAt: new Date(Date.now() + retryIn * 60_000) } },
    { returnDocument: 'after' },
  );
}

/**
 * Dispatch due deliveries. Per (app, document) only the oldest pending delivery is attempted,
 * so events of one document arrive in order.
 */
export async function dispatchDue({ limit = 50 } = {}) {
  const pending = await WebhookDelivery.find({ state: 'pending' }).sort({ createdAt: 1 }).limit(500).lean();
  const seen = new Set();
  let attempted = 0;
  for (const d of pending) {
    const k = `${d.appId}:${d.documentId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (d.nextRetryAt && d.nextRetryAt > new Date()) continue;
    // Claim: push nextRetryAt forward so a concurrent dispatcher skips it.
    const claimed = await WebhookDelivery.findOneAndUpdate(
      { _id: d._id, state: 'pending', nextRetryAt: d.nextRetryAt },
      { $set: { nextRetryAt: new Date(Date.now() + 60_000) } },
      { returnDocument: 'after' },
    );
    if (!claimed) continue;
    await attemptDelivery({ ...claimed.toObject(), nextRetryAt: d.nextRetryAt });
    attempted += 1;
    if (attempted >= limit) break;
  }
  return attempted;
}
