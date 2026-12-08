// Documents and slots: creation, state transitions (spec §9), access rules (spec §7.2).
import mongoose from 'mongoose';
import { Document, DocumentType, DocumentVersion, SignatureSlot, Signature, User, getSettings, nextSeq } from '../../db/models.js';
import { AppError, errors } from '../../lib/errors.js';
import { sha256 } from '../../lib/crypto.js';
import { addDays } from '../../lib/time.js';
import { audit } from '../../audit/audit.js';
import { config } from '../../config/index.js';
import { documentDir, writeFileAtomic } from '../../storage/files.js';
import { validateUpload } from '../../pdf/validate.js';
import { enqueue, JOBS } from '../../jobs/queue.js';
import { emitWebhook } from '../webhooks/service.js';
import { notifySlotAssigned, notifyCompleted } from '../../notifications/events.js';
import { resolveRole, roleLabel } from './roles.js';

export const ACTIVE_SLOT = ['pending', 'signed'];
const HIDDEN_FOR_USERS = ['scheduled_purge', 'purged'];
const SIGNING_LOCK_STALE_MS = 10 * 60_000;

// ---------------------------------------------------------------- access
export const isAdmin = (user) => user?.globalRole === 'admin';
export const isOwner = (user, doc) => Boolean(user && doc.ownerUserId && String(doc.ownerUserId) === String(user._id));

export async function isSigner(user, doc) {
  return Boolean(await SignatureSlot.exists({ documentId: doc._id, resolvedUserId: user._id }));
}

/** Load a document by id or code for a portal user; 404 when the user may not see it (spec §7.2). */
export async function findDocForUser(idOrCode, user) {
  const q = mongoose.isValidObjectId(idOrCode) ? { _id: idOrCode } : { code: String(idOrCode).toUpperCase() };
  const doc = await Document.findOne(q);
  if (!doc) throw errors.notFound('Documento no encontrado.');
  if (isAdmin(user)) return doc;
  if (HIDDEN_FOR_USERS.includes(doc.status)) throw errors.notFound('Documento no encontrado.');
  if (isOwner(user, doc) || (await isSigner(user, doc))) return doc;
  throw errors.notFound('Documento no encontrado.');
}

export function assertCanManage(user, doc) {
  if (!(isAdmin(user) || isOwner(user, doc))) throw errors.notFound('Documento no encontrado.');
}

export function assertDownloadable(doc) {
  if (['scheduled_purge', 'purged'].includes(doc.status)) throw errors.invalidState('El documento está programado para eliminación; las descargas están bloqueadas.');
  if (!doc.currentVersion) throw errors.invalidState('El documento aún no tiene versiones.');
}

// ---------------------------------------------------------------- creation
async function nextDocumentCode(now = new Date()) {
  const year = now.getUTCFullYear();
  const n = await nextSeq(`document-${year}`);
  return `ESG-${year}-${String(n).padStart(6, '0')}`;
}

/**
 * Create a document from an upload (portal or integration API). Validation happens here so the
 * caller gets 413/415/422 synchronously; conversion and anchors run in the worker.
 */
export async function createDocument({ buffer, filename, title, typeCode, ownerUserId, source, expiresInDays, slotsRequest = null, actor, ip }) {
  const type = await DocumentType.findOne({ code: String(typeCode).toUpperCase(), active: true }).lean();
  if (!type) throw new AppError(400, 'VALIDATION_ERROR', `Tipo de documento desconocido: ${typeCode}.`, [{ path: 'typeCode', message: 'Tipo desconocido' }]);
  const settings = await getSettings();
  if (buffer.length > settings.maxUploadMb * 1024 * 1024) throw errors.tooLarge(`El archivo supera ${settings.maxUploadMb} MB.`);
  const info = await validateUpload(buffer, { maxPages: config.limits.maxPages });

  const _id = new mongoose.Types.ObjectId();
  const now = new Date();
  const storageDir = documentDir(_id, now);
  const ext = info.kind === 'pdf' ? 'pdf' : 'docx';
  const originalPath = await writeFileAtomic(`${storageDir}/original.${ext}`, buffer);

  const doc = await Document.create({
    _id,
    code: await nextDocumentCode(now),
    title: title.trim(),
    typeCode: type.code,
    ownerUserId: ownerUserId || null,
    source,
    status: 'processing',
    original: { path: originalPath, filename: String(filename || `original.${ext}`).slice(0, 200), mime: info.mime, sizeBytes: buffer.length, sha256: sha256(buffer) },
    pageCount: info.pageCount || null,
    storageDir,
    expiresAt: addDays(now, expiresInDays || type.defaultExpiryDays),
    pendingSlotsRequest: slotsRequest,
    hasPriorDigitalSignatures: Boolean(info.hasDigitalSignatures),
  });
  await audit({
    actor,
    action: 'document.created',
    target: { type: 'document', id: doc._id },
    details: { code: doc.code, typeCode: type.code, source: source.kind, sha256: doc.original.sha256, kind: info.kind },
    ip,
  });
  await enqueue(JOBS.PREPARE, { documentId: String(doc._id) });
  return doc;
}

// ---------------------------------------------------------------- slots
/**
 * Create slots on anchors. Validates everything first, then inserts (all or nothing).
 * @param {object} doc hydrated Document
 * @param {string[]} anchorKeys
 * @param {{type: 'user'|'app'|'system', id: string}} requestedBy
 */
export async function createSlots(doc, anchorKeys, requestedBy, { actor, ip, initial = false } = {}) {
  if (!['ready', 'pending', 'completed'].includes(doc.status)) {
    throw errors.invalidState(`No se pueden solicitar firmas en un documento con estado "${doc.status}".`);
  }
  if (!doc.anchors.length) throw new AppError(422, 'NO_ANCHORS', 'El documento no tiene lugares de firma. Coloca los recuadros manualmente.');
  const keys = [...new Set(anchorKeys)];
  if (!keys.length) throw errors.validation([{ path: 'anchors', message: 'Selecciona al menos un lugar de firma' }]);
  const missing = keys.filter((k) => !doc.anchors.some((a) => a.key === k));
  if (missing.length) throw new AppError(422, 'ANCHOR_NOT_FOUND', `No se encontró en el documento: ${missing.join(', ')}.`, { missing });
  const taken = await SignatureSlot.find({ documentId: doc._id, anchorKey: { $in: keys }, status: { $in: ACTIVE_SLOT } }, { anchorKey: 1 }).lean();
  if (taken.length) {
    throw errors.invalidState('Algunos lugares de firma ya tienen una firma solicitada o realizada.', { anchors: taken.map((t) => t.anchorKey) });
  }

  const resolved = [];
  for (const key of keys) {
    const anchor = doc.anchors.find((a) => a.key === key);
    const { user } = await resolveRole(anchor.roleKey, doc);
    resolved.push({ anchor, user });
  }

  const now = new Date();
  if (!doc.expiresAt || doc.expiresAt < now) {
    const type = await DocumentType.findOne({ code: doc.typeCode }).lean();
    doc.expiresAt = addDays(now, type?.defaultExpiryDays || 15);
  }
  const slots = await SignatureSlot.insertMany(
    resolved.map(({ anchor, user }) => ({
      documentId: doc._id,
      anchorKey: anchor.key,
      roleKey: anchor.roleKey,
      resolvedUserId: user._id,
      requestedBy,
      requestedAt: now,
    })),
  );
  doc.status = 'pending';
  doc.completedAt = null;
  await doc.save();

  for (const s of slots) {
    await audit({
      actor,
      action: 'slot.created',
      target: { type: 'document', id: doc._id },
      details: { slotId: String(s._id), anchorKey: s.anchorKey, roleKey: s.roleKey, resolvedUserId: String(s.resolvedUserId) },
      ip,
    });
    await notifySlotAssigned(doc, s);
    if (!initial) await emitWebhook(doc, 'slot.created', { slot: await slotPayload(s) });
  }
  return slots;
}

export async function slotPayload(slot) {
  const u = await User.findById(slot.resolvedUserId).populate('positionId', 'title').lean();
  const sig = slot.signatureId ? await Signature.findById(slot.signatureId).lean() : null;
  return {
    slotId: String(slot._id),
    anchor: slot.anchorKey,
    roleKey: slot.roleKey,
    signer: u ? { z: u.z, fullName: u.fullName, position: u.positionId?.title || null } : null,
    status: slot.status,
    ...(sig
      ? { signedAt: sig.signedAt, signatureId: sig._id, verifyUrl: `${config.publicBaseUrl}/v/${sig._id}` }
      : {}),
  };
}

export function slotIsBeingSigned(slot) {
  return Boolean(slot.signing && Date.now() - new Date(slot.signing.at).getTime() < SIGNING_LOCK_STALE_MS);
}

export async function cancelSlot(doc, slotId, { actor, ip }) {
  const slot = await SignatureSlot.findOne({ _id: slotId, documentId: doc._id });
  if (!slot) throw errors.notFound('Firma solicitada no encontrada.');
  if (slot.status !== 'pending') throw errors.invalidState('Solo se pueden cancelar firmas pendientes.');
  if (slotIsBeingSigned(slot)) throw errors.invalidState('La firma se está procesando en este momento.');
  const updated = await SignatureSlot.findOneAndUpdate(
    { _id: slot._id, status: 'pending' },
    { $set: { status: 'cancelled', closedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) throw errors.invalidState('La firma ya no está pendiente.');
  await audit({ actor, action: 'slot.cancelled', target: { type: 'document', id: doc._id }, details: { slotId: String(slot._id), anchorKey: slot.anchorKey }, ip });
  await emitWebhook(doc, 'slot.cancelled', { slot: await slotPayload(updated) });
  await recomputeStatus(doc._id);
  return updated;
}

export async function cancelDocument(doc, reason, { actor, ip }) {
  if (!['ready', 'pending'].includes(doc.status)) throw errors.invalidState('Solo se pueden cancelar documentos listos o pendientes.');
  const busy = await SignatureSlot.find({ documentId: doc._id, status: 'pending' }).lean();
  if (busy.some(slotIsBeingSigned)) throw errors.invalidState('Hay una firma procesándose; intenta en unos segundos.');
  await SignatureSlot.updateMany({ documentId: doc._id, status: 'pending' }, { $set: { status: 'cancelled', closedAt: new Date() } });
  doc.status = 'cancelled';
  doc.cancelReason = reason;
  await doc.save();
  await audit({ actor, action: 'document.cancelled', target: { type: 'document', id: doc._id }, details: { reason, cancelledSlots: busy.length }, ip });
  await emitWebhook(doc, 'document.cancelled', { reason });
  return doc;
}

/**
 * After a slot leaves `pending`: pending → completed (≥1 signed) or ready (none signed) (spec §9.1).
 * Returns the new status.
 */
export async function recomputeStatus(documentId) {
  const doc = await Document.findById(documentId);
  if (!doc || doc.status !== 'pending') return doc?.status;
  const pending = await SignatureSlot.countDocuments({ documentId, status: 'pending' });
  if (pending > 0) return 'pending';
  const signed = await SignatureSlot.countDocuments({ documentId, status: 'signed' });
  const next = signed > 0 ? 'completed' : 'ready';
  const updated = await Document.findOneAndUpdate(
    { _id: documentId, status: 'pending' },
    { $set: { status: next, completedAt: next === 'completed' ? new Date() : null } },
    { returnDocument: 'after' },
  );
  if (updated && next === 'completed') {
    await audit({ actor: { type: 'system', id: 'system' }, action: 'document.completed', target: { type: 'document', id: documentId }, details: { signed } });
    await notifyCompleted(updated);
    await emitWebhook(updated, 'document.completed');
  }
  return next;
}

// ---------------------------------------------------------------- read models
export async function documentDetail(doc, user) {
  const [owner, type, slots, versions] = await Promise.all([
    doc.ownerUserId ? User.findById(doc.ownerUserId).populate('positionId', 'title').lean() : null,
    DocumentType.findOne({ code: doc.typeCode }).lean(),
    SignatureSlot.find({ documentId: doc._id }).sort({ requestedAt: 1 }).lean(),
    DocumentVersion.find({ documentId: doc._id }).sort({ number: 1 }).lean(),
  ]);
  const userIds = [...new Set(slots.map((s) => String(s.resolvedUserId)))];
  const users = await User.find({ _id: { $in: userIds } }).populate('positionId', 'title').lean();
  const signatures = await Signature.find({ documentId: doc._id }).lean();
  const byId = (id) => users.find((u) => String(u._id) === String(id));
  const canManage = isAdmin(user) || isOwner(user, doc);
  const labels = {};
  for (const k of new Set([...doc.anchors.map((a) => a.roleKey), ...slots.map((s) => s.roleKey)])) labels[k] = await roleLabel(k);

  const activeByAnchor = new Map(slots.filter((s) => ACTIVE_SLOT.includes(s.status)).map((s) => [s.anchorKey, s]));
  const anchors = [];
  for (const a of doc.anchors) {
    const slot = activeByAnchor.get(a.key);
    const entry = { key: a.key, roleKey: a.roleKey, roleLabel: labels[a.roleKey], page: a.page, x: a.x, y: a.y, w: a.w, h: a.h, origin: a.origin, slotId: slot?._id || null, slotStatus: slot?.status || null };
    if (!slot && canManage && ['ready', 'pending', 'completed'].includes(doc.status)) {
      try {
        const { user: u } = await resolveRole(a.roleKey, doc);
        const full = await User.findById(u._id).populate('positionId', 'title').lean();
        entry.resolvesTo = { z: full.z, fullName: full.fullName, position: full.positionId?.title || null };
      } catch (err) {
        entry.resolveError = { code: err.code, message: err.message };
      }
    }
    anchors.push(entry);
  }

  return {
    id: doc._id,
    code: doc.code,
    title: doc.title,
    typeCode: doc.typeCode,
    typeName: type?.name || doc.typeCode,
    status: doc.status,
    source: { kind: doc.source.kind, externalRef: doc.source.externalRef || null },
    owner: owner ? { z: owner.z, fullName: owner.fullName, position: owner.positionId?.title || null } : null,
    original: { filename: doc.original?.filename, mime: doc.original?.mime, sizeBytes: doc.original?.sizeBytes, sha256: doc.original?.sha256 },
    pageCount: doc.pageCount,
    currentVersion: doc.currentVersion,
    expiresAt: doc.expiresAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    completedAt: doc.completedAt,
    failure: doc.failure,
    cancelReason: doc.cancelReason,
    hasPriorDigitalSignatures: doc.hasPriorDigitalSignatures,
    deletion: doc.deletion ? { state: doc.deletion.state } : null,
    anchors,
    slots: slots.map((s) => {
      const u = byId(s.resolvedUserId);
      const sig = signatures.find((g) => g._id === s.signatureId);
      return {
        id: s._id,
        anchorKey: s.anchorKey,
        roleKey: s.roleKey,
        roleLabel: labels[s.roleKey],
        status: s.status,
        signer: u ? { z: u.z, fullName: u.fullName, position: u.positionId?.title || null } : null,
        requestedAt: s.requestedAt,
        closedAt: s.closedAt,
        signatureId: s.signatureId,
        shortCode: sig?.shortCode || null,
        signedAt: sig?.signedAt || null,
        versionAfter: sig?.versionAfter || null,
        isMine: String(s.resolvedUserId) === String(user._id),
        inProgress: s.status === 'pending' && slotIsBeingSigned(s),
      };
    }),
    versions: versions.map((v) => ({ number: v.number, sha256: v.sha256, prevSha256: v.prevSha256, cause: v.cause, signatureId: v.signatureId, sizeBytes: v.sizeBytes, createdAt: v.createdAt })),
    permissions: { manage: canManage, admin: isAdmin(user) },
  };
}
