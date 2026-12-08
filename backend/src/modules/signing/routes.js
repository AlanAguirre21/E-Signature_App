// Inbox and signing endpoints (spec §10.4, §12, §21).
import { Router } from 'express';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Document, DocumentType, OtpChallenge, SignatureSlot, SignBatch, User } from '../../db/models.js';
import { parse, errors, AppError } from '../../lib/errors.js';
import { audit, actors } from '../../audit/audit.js';
import { enqueue, JOBS } from '../../jobs/queue.js';
import { requireUser, requireCsrf } from '../auth/session.js';
import { verifyPinOrThrow } from '../auth/pin.js';
import { issueOtp, consumeOtp } from '../auth/otp.js';
import { roleLabel } from '../documents/roles.js';
import { slotIsBeingSigned } from '../documents/service.js';
import { validateSlotsForSigning } from './service.js';

export const signingRouter = Router();
signingRouter.use(requireUser, requireCsrf);

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'id inválido');

// ---------------------------------------------------------------- inbox (FR-SIGN-01)
signingRouter.get('/inbox', async (req, res) => {
  const slots = await SignatureSlot.find({ resolvedUserId: req.user._id, status: 'pending' }).sort({ requestedAt: -1 }).lean();
  const docs = await Document.find({ _id: { $in: slots.map((s) => s.documentId) }, status: 'pending' }, { anchors: 0 }).lean();
  const owners = await User.find({ _id: { $in: docs.map((d) => d.ownerUserId).filter(Boolean) } }, { fullName: 1, z: 1 }).lean();
  const types = await DocumentType.find({ code: { $in: [...new Set(docs.map((d) => d.typeCode))] } }, { code: 1, name: 1 }).lean();
  const labels = {};
  for (const k of new Set(slots.map((s) => s.roleKey))) labels[k] = await roleLabel(k);
  const items = [];
  for (const s of slots) {
    const d = docs.find((x) => String(x._id) === String(s.documentId));
    if (!d) continue;
    const owner = owners.find((o) => String(o._id) === String(d.ownerUserId));
    items.push({
      slotId: s._id,
      anchorKey: s.anchorKey,
      roleKey: s.roleKey,
      roleLabel: labels[s.roleKey],
      requestedAt: s.requestedAt,
      inProgress: slotIsBeingSigned(s),
      document: {
        id: d._id,
        code: d.code,
        title: d.title,
        typeCode: d.typeCode,
        typeName: types.find((t) => t.code === d.typeCode)?.name || d.typeCode,
        owner: owner ? owner.fullName : d.source?.kind === 'api' ? 'Aplicación externa' : '—',
        currentVersion: d.currentVersion,
        expiresAt: d.expiresAt,
      },
    });
  }
  res.json({ count: items.length, items });
});

// ---------------------------------------------------------------- consent preview (FR-SIGN-03)
signingRouter.post('/sign/consent', async (req, res) => {
  const body = parse(z.object({ slotIds: z.array(objectId).min(1).max(20) }), req.body);
  const list = await validateSlotsForSigning(body.slotIds, req.user);
  res.json({ items: list.map(({ slot, doc, consent }) => ({ slotId: slot._id, documentId: doc._id, code: doc.code, title: doc.title, version: doc.currentVersion, consentText: consent })) });
});

// ---------------------------------------------------------------- start: PIN → OTP bound to the slots
signingRouter.post('/sign/start', async (req, res) => {
  const body = parse(
    z.object({ slotIds: z.array(objectId).min(1).max(20), pin: z.string().regex(/^\d{6}$/), consentAccepted: z.literal(true) }),
    req.body,
  );
  await verifyPinOrThrow(req.user, body.pin, { ip: req.ip });
  const list = await validateSlotsForSigning(body.slotIds, req.user);
  const consents = Object.fromEntries(list.map(({ slot, consent }) => [String(slot._id), consent]));
  const otp = await issueOtp(req.user, 'sign', {
    slotIds: list.map((x) => x.slot._id),
    context: { consents },
    documentCount: new Set(list.map((x) => String(x.doc._id))).size,
    ip: req.ip,
  });
  res.json(otp);
});

// ---------------------------------------------------------------- confirm: OTP → enqueue jobs (202)
signingRouter.post('/sign/confirm', async (req, res) => {
  const body = parse(z.object({ challengeId: z.string(), code: z.string().regex(/^\d{6}$/) }), req.body);
  const pre = await OtpChallenge.findById(body.challengeId).catch(() => null);
  if (!pre || pre.purpose !== 'sign' || String(pre.userId) !== String(req.user._id)) {
    throw new AppError(401, 'INVALID_CODE', 'Código incorrecto o vencido.');
  }
  const ch = await consumeOtp(body.challengeId, body.code, { purpose: 'sign', userId: req.user._id, slotIds: pre.slotIds });

  const batchId = crypto.randomUUID();
  const items = [];
  const rejected = [];
  for (const slotId of ch.slotIds) {
    // Claim the slot for this batch (prevents double processing).
    const slot = await SignatureSlot.findOneAndUpdate(
      {
        _id: slotId,
        resolvedUserId: req.user._id,
        status: 'pending',
        $or: [{ signing: null }, { 'signing.at': { $lt: new Date(Date.now() - 10 * 60_000) } }],
      },
      { $set: { signing: { batchId, at: new Date() } } },
      { returnDocument: 'after' },
    );
    if (!slot) {
      rejected.push(slotId);
      continue;
    }
    items.push({ slotId: slot._id, documentId: slot.documentId, status: 'queued', consent: ch.context?.consents?.[String(slot._id)] });
  }
  await SignBatch.create({
    _id: batchId,
    userId: req.user._id,
    otpChallengeId: String(ch._id),
    client: { ip: req.ip, userAgent: String(req.get('user-agent') || '').slice(0, 300) },
    items: [
      ...items,
      ...rejected.map((slotId) => ({ slotId, status: 'failed', errorCode: 'INVALID_STATE', errorMessage: 'La firma ya no está pendiente.' })),
    ],
  });
  await audit({
    actor: actors.user(req.user),
    action: 'signature.confirmed',
    target: { type: 'user', id: req.user._id },
    details: { batchId, slots: items.length, rejected: rejected.length },
    ip: req.ip,
  });
  for (const documentId of new Set(items.map((i) => String(i.documentId)))) {
    await enqueue(JOBS.SIGN, { batchId, documentId });
  }
  res.status(202).json({ jobId: batchId, batchId });
});

// ---------------------------------------------------------------- job progress (FR-SIGN-06/08)
signingRouter.get('/jobs/:jobId', async (req, res) => {
  const batch = await SignBatch.findOne({ _id: String(req.params.jobId), userId: req.user._id }).lean();
  if (!batch) throw errors.notFound();
  const docs = await Document.find({ _id: { $in: batch.items.map((i) => i.documentId).filter(Boolean) } }, { code: 1, title: 1 }).lean();
  const done = batch.items.every((i) => i.status !== 'queued');
  res.json({
    jobId: batch._id,
    done,
    items: batch.items.map((i) => {
      const d = docs.find((x) => String(x._id) === String(i.documentId));
      return {
        slotId: i.slotId,
        documentId: i.documentId,
        code: d?.code,
        title: d?.title,
        status: i.status,
        version: i.version,
        signatureId: i.signatureId,
        error: i.errorCode ? { code: i.errorCode, message: i.errorMessage } : null,
      };
    }),
  });
});
