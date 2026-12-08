// Signing (spec §12): validation, consent text, and the worker's stamp-and-seal job.
import { Document, DocumentVersion, IntegrityAlert, Signature, SignatureSlot, SignBatch, User } from '../../db/models.js';
import { AppError } from '../../lib/errors.js';
import { sha256, newSignatureId } from '../../lib/crypto.js';
import { formatStamp } from '../../lib/time.js';
import { logger } from '../../lib/logger.js';
import { audit, actors } from '../../audit/audit.js';
import { config } from '../../config/index.js';
import { readFile, writeFileAtomic, fileExists, versionFileName } from '../../storage/files.js';
import { stampSignature } from '../../pdf/stamp.js';
import { sealPdf } from '../../pdf/seal.js';
import { emitWebhook } from '../webhooks/service.js';
import { notifyAdmins } from '../../notifications/events.js';
import { recomputeStatus, slotIsBeingSigned } from '../documents/service.js';
import { roleLabel } from '../documents/roles.js';

const LOCK_STALE_MS = 2 * 60_000;

/** Consent text, spec §12.4 (stored verbatim with the signature). */
export function consentText({ fullName, z, positionTitle, code, title, version }) {
  return (
    `Yo, ${fullName} (${z}), con el puesto de ${positionTitle}, apruebo y firmo electrónicamente el documento ${code} — ${title}, versión ${version}. ` +
    'Reconozco que esta firma electrónica, autenticada con mi PIN personal y un código enviado a mi cuenta de Microsoft Teams, ' +
    'tiene el mismo efecto que mi firma autógrafa para fines internos de ZF El Salto.'
  );
}

export async function userSnapshot(userId) {
  const u = await User.findById(userId).populate('positionId', 'title').populate('areaId', 'name');
  return { user: u, positionTitle: u?.positionId?.title || '—', areaName: u?.areaId?.name || '—' };
}

/**
 * Pre-checks before issuing a signing OTP (spec §12.3 items 1–5).
 * @returns {Promise<Array<{slot, doc, consent}>>}
 */
export async function validateSlotsForSigning(slotIds, user) {
  const max = config.limits.maxBatch;
  if (!slotIds.length || slotIds.length > max) throw new AppError(400, 'VALIDATION_ERROR', `Selecciona entre 1 y ${max} firmas.`);
  if (!user.signatureImage || !fileExists(user.signatureImage.path)) {
    throw new AppError(409, 'NO_SIGNATURE_IMAGE', 'Antes de firmar, guarda tu firma en tu perfil.');
  }
  const { positionTitle } = await userSnapshot(user._id);
  const slots = await SignatureSlot.find({ _id: { $in: slotIds } });
  const problems = [];
  const out = [];
  for (const id of slotIds) {
    const slot = slots.find((s) => String(s._id) === String(id));
    if (!slot || String(slot.resolvedUserId) !== String(user._id)) {
      problems.push({ slotId: id, code: 'NOT_FOUND', message: 'Firma no encontrada.' });
      continue;
    }
    const doc = await Document.findById(slot.documentId);
    if (slot.status !== 'pending') problems.push({ slotId: id, code: 'INVALID_STATE', message: 'La firma ya no está pendiente.' });
    else if (slotIsBeingSigned(slot)) problems.push({ slotId: id, code: 'IN_PROGRESS', message: 'La firma ya se está procesando.' });
    else if (!doc || doc.status !== 'pending') problems.push({ slotId: id, code: 'INVALID_STATE', message: 'El documento no acepta firmas en su estado actual.' });
    else if (doc.expiresAt && doc.expiresAt < new Date()) problems.push({ slotId: id, code: 'EXPIRED', message: 'El documento venció.' });
    else {
      out.push({
        slot,
        doc,
        consent: consentText({ fullName: user.fullName, z: user.z, positionTitle, code: doc.code, title: doc.title, version: doc.currentVersion }),
      });
    }
  }
  if (problems.length) throw new AppError(409, 'INVALID_STATE', 'Algunas firmas seleccionadas no se pueden firmar.', { problems });
  return out;
}

// ---------------------------------------------------------------- document lock (spec §6.4)
async function acquireLock(documentId, by, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const got = await Document.findOneAndUpdate(
      { _id: documentId, $or: [{ lock: null }, { 'lock.at': { $lt: new Date(Date.now() - LOCK_STALE_MS) } }] },
      { $set: { lock: { by, at: new Date() } } },
      { returnDocument: 'after' },
    );
    if (got) return got;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new AppError(503, 'LOCK_TIMEOUT', 'El documento está ocupado; intenta de nuevo.');
}

const releaseLock = (documentId, by) => Document.updateOne({ _id: documentId, 'lock.by': by }, { $set: { lock: null } });
const refreshLock = (documentId, by) => Document.updateOne({ _id: documentId, 'lock.by': by }, { $set: { 'lock.at': new Date() } });

async function raiseIntegrityAlert(doc, versionNumber, details) {
  await IntegrityAlert.create({ documentId: doc._id, versionNumber, kind: 'file_hash_mismatch', details });
  await audit({ actor: actors.system(), action: 'integrity.alert', target: { type: 'document', id: doc._id }, details: { versionNumber, ...details } });
  await notifyAdmins('admin_alert', { message: `Alerta de integridad en ${doc.code} versión ${versionNumber}.` });
}

/**
 * Sign one slot inside the document lock. Returns { signatureId, version }.
 * Order (spec §23.2): published file → DB records → working copy.
 */
async function signSlot(batch, item, lockBy) {
  const slot = await SignatureSlot.findById(item.slotId);
  if (!slot || slot.status !== 'pending' || String(slot.resolvedUserId) !== String(batch.userId) || slot.signing?.batchId !== batch._id) {
    throw new AppError(409, 'INVALID_STATE', 'La firma ya no está pendiente.');
  }
  const doc = await Document.findById(slot.documentId);
  if (!doc || doc.status !== 'pending') throw new AppError(409, 'INVALID_STATE', 'El documento no acepta firmas en su estado actual.');
  if (doc.expiresAt && doc.expiresAt < new Date()) throw new AppError(409, 'EXPIRED', 'El documento venció.');
  const { user, positionTitle, areaName } = await userSnapshot(batch.userId);
  if (!user?.active) throw new AppError(409, 'INVALID_STATE', 'Usuario inactivo.');
  if (!user.signatureImage || !fileExists(user.signatureImage.path)) throw new AppError(409, 'NO_SIGNATURE_IMAGE', 'No tienes firma guardada.');

  // §12.3 item 6: the DB hash of the latest version must match the files on disk.
  const n = doc.currentVersion;
  const latest = await DocumentVersion.findOne({ documentId: doc._id, number: n }).lean();
  const publishedBytes = latest && fileExists(latest.path) ? await readFile(latest.path) : null;
  const workingBytes = fileExists(doc.workingPath) ? await readFile(doc.workingPath) : null;
  if (!publishedBytes || !workingBytes || sha256(publishedBytes) !== latest.sha256 || sha256(workingBytes) !== latest.workingSha256) {
    await raiseIntegrityAlert(doc, n, { stage: 'pre-sign', publishedOk: publishedBytes ? sha256(publishedBytes) === latest?.sha256 : false });
    throw new AppError(500, 'INTEGRITY_MISMATCH', 'La verificación de integridad del documento falló. Se avisó a los administradores.');
  }

  const anchor = doc.anchors.find((a) => a.key === slot.anchorKey);
  if (!anchor) throw new AppError(422, 'ANCHOR_NOT_FOUND', 'No se encontró el lugar de firma.');

  const signatureId = newSignatureId();
  const shortCode = signatureId.slice(0, 8);
  const signedAt = new Date();
  const label = await roleLabel(slot.roleKey);

  const stamped = await stampSignature(workingBytes, {
    anchor,
    qrUrl: `${config.publicBaseUrl}/v/${signatureId}`,
    signaturePng: await readFile(user.signatureImage.path),
    line1: `${user.fullName} · ${positionTitle}`,
    line2: `${formatStamp(signedAt)} · ID ${shortCode}`,
    border: true,
  });
  await refreshLock(doc._id, lockBy);
  const sealed = await sealPdf(stamped, { reason: `Firma de ${user.fullName} (${positionTitle}) — ${signatureId}`, signingTime: signedAt });
  const next = n + 1;
  const hashAfter = sha256(sealed);
  const publishedPath = await writeFileAtomic(`${doc.storageDir}/${versionFileName(next)}`, sealed);

  await Signature.create({
    _id: signatureId,
    shortCode,
    documentId: doc._id,
    slotId: slot._id,
    userId: user._id,
    snapshot: { z: user.z, fullName: user.fullName, positionTitle, areaName, roleKey: slot.roleKey, roleLabel: label },
    anchorKey: slot.anchorKey,
    signedAt,
    versionBefore: n,
    versionAfter: next,
    hashBefore: latest.sha256,
    hashAfter,
    signatureImageSha256: user.signatureImage.sha256,
    consentText: item.consent,
    auth: { method: 'pin+teams_otp', otpChallengeId: batch.otpChallengeId },
    client: batch.client,
    batchId: batch._id,
  });
  await DocumentVersion.create({
    documentId: doc._id,
    number: next,
    path: publishedPath,
    sha256: hashAfter,
    workingSha256: sha256(stamped),
    prevSha256: latest.sha256,
    cause: 'signature',
    signatureId,
    sizeBytes: sealed.length,
  });
  await SignatureSlot.updateOne({ _id: slot._id }, { $set: { status: 'signed', signatureId, closedAt: signedAt, signing: null } });
  await Document.updateOne({ _id: doc._id }, { $set: { currentVersion: next } });
  await writeFileAtomic(doc.workingPath, stamped, { mode: 0o640, overwrite: true });

  await audit({
    actor: actors.user(user),
    action: 'signature.completed',
    target: { type: 'document', id: doc._id },
    details: { signatureId, slotId: String(slot._id), anchorKey: slot.anchorKey, versionAfter: next, hashAfter, batchId: batch._id },
    ip: batch.client?.ip,
  });
  await emitWebhook(doc, 'signature.completed', {
    signature: { signatureId, anchor: slot.anchorKey, signer: { z: user.z, fullName: user.fullName, position: positionTitle }, signedAt: signedAt.toISOString() },
  });
  return { signatureId, version: next };
}

/** Worker job: sign all slots of one batch that belong to one document, sequentially. */
export async function runSignJob({ batchId, documentId }) {
  const batch = await SignBatch.findById(batchId).lean();
  if (!batch) return;
  const items = batch.items.filter((i) => String(i.documentId) === String(documentId) && i.status === 'queued');
  if (!items.length) return;
  const lockBy = `${batchId}:${process.pid}`;
  const setItem = (slotId, patch) =>
    SignBatch.updateOne({ _id: batchId, 'items.slotId': slotId }, { $set: Object.fromEntries(Object.entries(patch).map(([k, v]) => [`items.$.${k}`, v])) });

  try {
    await acquireLock(documentId, lockBy);
  } catch (err) {
    for (const it of items) {
      await setItem(it.slotId, { status: 'failed', errorCode: err.code || 'LOCK_TIMEOUT', errorMessage: err.message });
      await SignatureSlot.updateOne({ _id: it.slotId, 'signing.batchId': batchId }, { $set: { signing: null } });
    }
    return;
  }
  try {
    for (const it of items) {
      try {
        const r = await signSlot(batch, it, lockBy);
        await setItem(it.slotId, { status: 'signed', signatureId: r.signatureId, version: r.version });
      } catch (err) {
        if (!(err instanceof AppError)) logger.error({ err, slotId: String(it.slotId) }, 'signing failed');
        await setItem(it.slotId, {
          status: 'failed',
          errorCode: err instanceof AppError ? err.code : 'INTERNAL',
          errorMessage: err instanceof AppError ? err.message : 'Error interno al firmar.',
        });
        // Failed slots stay pending (spec §12.2).
        await SignatureSlot.updateOne({ _id: it.slotId, 'signing.batchId': batchId }, { $set: { signing: null } });
      }
    }
  } finally {
    await releaseLock(documentId, lockBy);
  }
  await recomputeStatus(documentId);
}
