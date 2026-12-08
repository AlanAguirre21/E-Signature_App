// Scheduled maintenance jobs (spec §28.4): reminders, expiry, integrity check, purge.
import { DeletionRequest, Document, DocumentType, DocumentVersion, IntegrityAlert, Settings, SignatureSlot, getSettings } from '../db/models.js';
import { audit, actors, verifyAuditChain } from '../audit/audit.js';
import { sha256 } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';
import { readFile, fileExists, removeDir } from '../storage/files.js';
import { notifyReminder, notifyExpired, notifyAdmins } from '../notifications/events.js';
import { emitWebhook } from '../modules/webhooks/service.js';
import { recomputeStatus, slotIsBeingSigned, slotPayload } from '../modules/documents/service.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** FR-NOT-02: reminder every `reminderEveryHours`, up to `maxReminders`; max 1 message/second. */
export async function sendReminders() {
  const now = Date.now();
  const types = await DocumentType.find().lean();
  const docs = await Document.find({ status: 'pending', expiresAt: { $gt: new Date() } }).lean();
  let sent = 0;
  for (const doc of docs) {
    const type = types.find((t) => t.code === doc.typeCode);
    if (!type || type.maxReminders <= 0) continue;
    const slots = await SignatureSlot.find({ documentId: doc._id, status: 'pending', remindersSent: { $lt: type.maxReminders } }).lean();
    for (const s of slots) {
      const last = (s.lastReminderAt || s.requestedAt).getTime();
      if (now - last < type.reminderEveryHours * 3600_000) continue;
      const claimed = await SignatureSlot.findOneAndUpdate(
        { _id: s._id, status: 'pending', remindersSent: s.remindersSent },
        { $inc: { remindersSent: 1 }, $set: { lastReminderAt: new Date() } },
      );
      if (!claimed) continue;
      await notifyReminder(doc, s);
      sent += 1;
      await sleep(1000);
    }
  }
  return sent;
}

/** Slots of documents past `expiresAt` become `expired` (spec §9.2). */
export async function expireSlots() {
  const docs = await Document.find({ status: 'pending', expiresAt: { $lte: new Date() } });
  let expired = 0;
  for (const doc of docs) {
    const slots = await SignatureSlot.find({ documentId: doc._id, status: 'pending' });
    for (const s of slots) {
      if (slotIsBeingSigned(s)) continue;
      const u = await SignatureSlot.findOneAndUpdate({ _id: s._id, status: 'pending' }, { $set: { status: 'expired', closedAt: new Date() } }, { returnDocument: 'after' });
      if (!u) continue;
      expired += 1;
      await audit({ actor: actors.system(), action: 'slot.expired', target: { type: 'document', id: doc._id }, details: { slotId: String(s._id), anchorKey: s.anchorKey } });
      await notifyExpired(doc, s);
      await emitWebhook(doc, 'slot.expired', { slot: await slotPayload(u) });
    }
    await recomputeStatus(doc._id);
  }
  return expired;
}

/** Nightly integrity job (spec §18.7). */
export async function integrityCheck() {
  const started = new Date();
  const chain = await verifyAuditChain();
  if (!chain.ok) {
    await IntegrityAlert.create({ documentId: null, kind: 'audit_chain_break', details: chain });
    await audit({ actor: actors.system(), action: 'integrity.alert', target: { type: 'auditLog', id: null }, details: chain });
    await notifyAdmins('admin_alert', { message: `La cadena del registro de auditoría está rota en la entrada ${chain.brokenAt}.` });
  }

  // Documents modified in the last 24 h plus a rotating 1/30 sample of all documents.
  const dayBucket = Math.floor(Date.now() / 86400_000) % 30;
  const since = new Date(Date.now() - 86400_000);
  const docs = await Document.find({ status: { $nin: ['purged', 'processing'] }, currentVersion: { $gt: 0 } }, { code: 1, updatedAt: 1 }).lean();
  const sample = docs.filter((d) => d.updatedAt >= since || parseInt(String(d._id).slice(-4), 16) % 30 === dayBucket);
  let mismatches = 0;
  for (const d of sample) {
    const versions = await DocumentVersion.find({ documentId: d._id }).lean();
    for (const v of versions) {
      const ok = fileExists(v.path) && sha256(await readFile(v.path)) === v.sha256;
      if (ok) continue;
      mismatches += 1;
      const known = await IntegrityAlert.exists({ documentId: d._id, versionNumber: v.number, resolvedAt: null });
      if (known) continue;
      const kind = fileExists(v.path) ? 'file_hash_mismatch' : 'file_missing';
      await IntegrityAlert.create({ documentId: d._id, versionNumber: v.number, kind, details: { expected: v.sha256 } });
      await audit({ actor: actors.system(), action: 'integrity.alert', target: { type: 'document', id: d._id }, details: { versionNumber: v.number, kind } });
      await notifyAdmins('admin_alert', { message: `Alerta de integridad: ${d.code} versión ${v.number} (${kind}).` });
    }
  }
  const result = { at: started, auditChain: chain, checkedDocuments: sample.length, mismatches };
  await getSettings();
  await Settings.updateOne({ _id: 'global' }, { $set: { lastIntegrityCheck: result } });
  logger.info(result, 'integrity check finished');
  return result;
}

/** Purge documents whose grace period ended; keep the tombstone (spec §23.5). */
export async function purgeDeleted() {
  const due = await DeletionRequest.find({ state: 'scheduled', purgeAt: { $lte: new Date() } });
  let purged = 0;
  for (const dr of due) {
    const doc = await Document.findById(dr.documentId);
    if (!doc || doc.status !== 'scheduled_purge') continue;
    try {
      if (doc.storageDir) await removeDir(doc.storageDir);
      await SignatureSlot.updateMany({ documentId: doc._id, status: 'pending' }, { $set: { status: 'cancelled', closedAt: new Date() } });
      const deletedAt = new Date();
      doc.status = 'purged';
      doc.deletion = { ...(doc.deletion?.toObject?.() || {}), state: 'purged', deletedAt };
      doc.workingPath = null;
      await doc.save();
      dr.state = 'purged';
      await dr.save();
      await audit({ actor: actors.system(), action: 'document.purged', target: { type: 'document', id: doc._id }, details: { requestId: String(dr._id) } });
      await emitWebhook(doc, 'document.deleted', { deletedAt: deletedAt.toISOString() });
      purged += 1;
    } catch (err) {
      logger.error({ err, documentId: String(doc._id) }, 'purge failed');
    }
  }
  return purged;
}
