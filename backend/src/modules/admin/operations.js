// Admin: API apps and webhook log (FR-ADM-05/06), controlled deletion (FR-ADM-07, spec §23.5).
import { Router } from 'express';
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { z } from 'zod';
import { App, Document, DeletionRequest, DocumentType, User, WebhookDelivery, getSettings, OtpChallenge } from '../../db/models.js';
import { parse, errors, AppError } from '../../lib/errors.js';
import { encrypt, randomBase62, sha256 } from '../../lib/crypto.js';
import { addDays } from '../../lib/time.js';
import { audit, actors } from '../../audit/audit.js';
import { verifyPinOrThrow } from '../auth/pin.js';
import { issueOtp, consumeOtp } from '../auth/otp.js';
import { attemptDelivery } from '../webhooks/service.js';
import { notify } from '../../notifications/powerAutomate.js';
import { config } from '../../config/index.js';

export const operationsRouter = Router();
const oid = z.string().refine((v) => mongoose.isValidObjectId(v), 'id inválido');
const act = (req) => ({ actor: actors.user(req.user), ip: req.ip });

// ---------------------------------------------------------------- API apps
const newApiKey = () => `esk_live_${randomBase62(40)}`;
const appDto = (a) => ({
  id: a._id,
  name: a.name,
  keyPrefix: a.keyPrefix,
  allowedDocTypes: a.allowedDocTypes,
  webhookUrl: a.webhookUrl,
  pushFileInWebhook: a.pushFileInWebhook,
  active: a.active,
  createdAt: a.createdAt,
  rotatedAt: a.rotatedAt,
  previousKeyValidUntil: a.previousKeyValidUntil && a.previousKeyValidUntil > new Date() ? a.previousKeyValidUntil : null,
});

const httpsUrl = z
  .string()
  .url()
  .refine((u) => u.startsWith('https://') || process.env.NODE_ENV !== 'production', 'El webhook debe ser HTTPS');

const appSchema = z.object({
  name: z.string().trim().regex(/^[a-z0-9-]{3,60}$/, 'Nombre: minúsculas, números y guiones'),
  allowedDocTypes: z.array(z.string().toUpperCase()).default([]),
  webhookUrl: httpsUrl.nullable().optional(),
  pushFileInWebhook: z.boolean().optional(),
  active: z.boolean().optional(),
});

async function assertTypes(codes) {
  const found = await DocumentType.find({ code: { $in: codes } }, { code: 1 }).lean();
  const missing = codes.filter((c) => !found.some((f) => f.code === c));
  if (missing.length) throw errors.validation([{ path: 'allowedDocTypes', message: `Tipos desconocidos: ${missing.join(', ')}` }]);
}

operationsRouter.get('/apps', async (_req, res) => res.json((await App.find().sort({ name: 1 }).lean()).map(appDto)));

operationsRouter.post('/apps', async (req, res) => {
  const body = parse(appSchema, req.body);
  await assertTypes(body.allowedDocTypes);
  const apiKey = newApiKey();
  const webhookSecret = crypto.randomBytes(32).toString('hex');
  const app = await App.create({ ...body, keyPrefix: apiKey.slice(0, 17), apiKeyHash: sha256(apiKey), webhookSecret: encrypt(webhookSecret) });
  await audit({ ...act(req), action: 'app.created', target: { type: 'app', id: app._id }, details: { name: app.name, allowedDocTypes: app.allowedDocTypes } });
  // Key and secret are shown once (FR-ADM-05).
  res.status(201).json({ app: appDto(app), apiKey, webhookSecret });
});

operationsRouter.put('/apps/:id', async (req, res) => {
  const body = parse(appSchema.omit({ name: true }).partial(), req.body);
  if (body.allowedDocTypes) await assertTypes(body.allowedDocTypes);
  const app = await App.findByIdAndUpdate(req.params.id, body, { returnDocument: 'after', runValidators: true });
  if (!app) throw errors.notFound();
  await audit({ ...act(req), action: 'app.updated', target: { type: 'app', id: app._id }, details: { fields: Object.keys(body) } });
  res.json(appDto(app));
});

// Rotation: new key issued; old key stays valid 7 more days (spec §19.1).
operationsRouter.post('/apps/:id/rotate-key', async (req, res) => {
  const app = await App.findById(req.params.id);
  if (!app) throw errors.notFound();
  const apiKey = newApiKey();
  app.previousKeyHash = app.apiKeyHash;
  app.previousKeyValidUntil = addDays(new Date(), 7);
  app.apiKeyHash = sha256(apiKey);
  app.keyPrefix = apiKey.slice(0, 17);
  app.rotatedAt = new Date();
  await app.save();
  await audit({ ...act(req), action: 'app.key_rotated', target: { type: 'app', id: app._id } });
  res.json({ app: appDto(app), apiKey });
});

operationsRouter.post('/apps/:id/revoke-previous-key', async (req, res) => {
  const app = await App.findByIdAndUpdate(req.params.id, { $set: { previousKeyHash: null, previousKeyValidUntil: null } }, { returnDocument: 'after' });
  if (!app) throw errors.notFound();
  await audit({ ...act(req), action: 'app.previous_key_revoked', target: { type: 'app', id: app._id } });
  res.json(appDto(app));
});

operationsRouter.post('/apps/:id/rotate-webhook-secret', async (req, res) => {
  const webhookSecret = crypto.randomBytes(32).toString('hex');
  const app = await App.findByIdAndUpdate(req.params.id, { $set: { webhookSecret: encrypt(webhookSecret) } }, { returnDocument: 'after' });
  if (!app) throw errors.notFound();
  await audit({ ...act(req), action: 'app.webhook_secret_rotated', target: { type: 'app', id: app._id } });
  res.json({ app: appDto(app), webhookSecret });
});

// ---------------------------------------------------------------- webhook delivery log
operationsRouter.get('/webhook-deliveries', async (req, res) => {
  const q = parse(z.object({ appId: oid.optional(), state: z.enum(['pending', 'delivered', 'failed']).optional(), page: z.coerce.number().int().min(1).default(1) }), req.query);
  const filter = {};
  if (q.appId) filter.appId = q.appId;
  if (q.state) filter.state = q.state;
  const [total, items] = await Promise.all([
    WebhookDelivery.countDocuments(filter),
    WebhookDelivery.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * 50).limit(50).populate('appId', 'name').lean(),
  ]);
  res.json({
    total,
    items: items.map((d) => ({
      id: d._id,
      deliveryId: d.deliveryId,
      app: d.appId?.name,
      event: d.event,
      documentCode: d.payload?.document?.code,
      state: d.state,
      attempts: d.attempts,
      lastStatus: d.lastStatus,
      lastError: d.lastError,
      nextRetryAt: d.nextRetryAt,
      createdAt: d.createdAt,
    })),
  });
});

operationsRouter.post('/webhook-deliveries/:id/resend', async (req, res) => {
  const d = await WebhookDelivery.findById(req.params.id);
  if (!d) throw errors.notFound();
  // Re-send keeps the same deliveryId so receivers can deduplicate.
  d.state = 'pending';
  d.attempts = 0;
  d.nextRetryAt = new Date();
  await d.save();
  const result = await attemptDelivery(d.toObject());
  await audit({ ...act(req), action: 'webhook.resent', target: { type: 'app', id: d.appId }, details: { deliveryId: d.deliveryId, result: result.state } });
  res.json({ state: result.state, lastStatus: result.lastStatus, lastError: result.lastError });
});

// ---------------------------------------------------------------- re-authentication (PIN + Teams OTP)
operationsRouter.post('/reauth/start', async (req, res) => {
  const body = parse(z.object({ pin: z.string().regex(/^\d{6}$/), action: z.enum(['deletion.request', 'deletion.approve', 'deletion.restore']), targetId: z.string() }), req.body);
  await verifyPinOrThrow(req.user, body.pin, { ip: req.ip });
  res.json(await issueOtp(req.user, 'admin', { context: { action: body.action, targetId: body.targetId }, ip: req.ip }));
});

async function consumeReauth(req, { challengeId, code }, action, targetId) {
  const pre = await OtpChallenge.findById(challengeId).catch(() => null);
  if (!pre || pre.context?.action !== action || String(pre.context?.targetId) !== String(targetId)) {
    throw new AppError(401, 'INVALID_CODE', 'Código incorrecto o vencido.');
  }
  await consumeOtp(challengeId, code, { purpose: 'admin', userId: req.user._id });
}

const reauthFields = { challengeId: z.string(), code: z.string().regex(/^\d{6}$/) };

// ---------------------------------------------------------------- deletion workflow (spec §23.5)
const DELETABLE = ['ready', 'pending', 'completed', 'cancelled', 'failed'];

async function twoAdminRule() {
  const settings = await getSettings();
  const admins = await User.countDocuments({ globalRole: 'admin', active: true });
  return { twoAdmins: settings.twoAdminDeletion && admins >= 2, softDeleteDays: settings.softDeleteDays };
}

operationsRouter.get('/deletions', async (_req, res) => {
  const reqs = await DeletionRequest.find().sort({ createdAt: -1 }).limit(200).populate('requestedBy', 'z fullName').lean();
  const docs = await Document.find({ _id: { $in: reqs.map((r) => r.documentId) } }, { code: 1, title: 1, status: 1, deletion: 1 }).lean();
  const approvers = await User.find({ _id: { $in: reqs.flatMap((r) => r.approvals.map((a) => a.userId)) } }, { z: 1, fullName: 1 }).lean();
  const rule = await twoAdminRule();
  res.json({
    rule,
    items: reqs.map((r) => {
      const d = docs.find((x) => String(x._id) === String(r.documentId));
      return {
        id: r._id,
        state: r.state,
        reason: r.reason,
        document: d ? { id: d._id, code: d.code, title: d.title, status: d.status } : null,
        requestedBy: r.requestedBy ? { id: r.requestedBy._id, z: r.requestedBy.z, fullName: r.requestedBy.fullName } : null,
        approvals: r.approvals.map((a) => ({ at: a.at, user: approvers.find((u) => String(u._id) === String(a.userId)) })),
        purgeAt: r.purgeAt,
        createdAt: r.createdAt,
      };
    }),
  });
});

operationsRouter.post('/deletions', async (req, res) => {
  const body = parse(z.object({ documentId: oid, reason: z.string().trim().min(20).max(1000), confirmCode: z.string(), ...reauthFields }), req.body);
  const doc = await Document.findById(body.documentId);
  if (!doc) throw errors.notFound();
  if (body.confirmCode.trim().toUpperCase() !== doc.code) throw errors.validation([{ path: 'confirmCode', message: 'El código escrito no coincide con el documento' }]);
  if (!DELETABLE.includes(doc.status)) throw errors.invalidState('El documento no se puede eliminar en su estado actual.');
  await consumeReauth(req, body, 'deletion.request', String(doc._id));

  const dr = await DeletionRequest.create({ documentId: doc._id, requestedBy: req.user._id, reason: body.reason });
  doc.deletion = { requestId: dr._id, state: 'requested', previousStatus: doc.status };
  doc.status = 'deletion_requested';
  await doc.save();
  await audit({ ...act(req), action: 'document.deletion_requested', target: { type: 'document', id: doc._id }, details: { requestId: String(dr._id), reason: body.reason } });

  const rule = await twoAdminRule();
  if (rule.twoAdmins) {
    const others = await User.find({ globalRole: 'admin', active: true, _id: { $ne: req.user._id } }).lean();
    for (const a of others) await notify({ user: a, kind: 'deletion_approval', params: { code: doc.code, title: doc.title }, link: `${config.publicBaseUrl}/admin/deletions` });
  }
  res.status(201).json({ id: dr._id, state: dr.state, rule });
});

operationsRouter.post('/deletions/:id/approve', async (req, res) => {
  const body = parse(z.object({ confirmCode: z.string(), ...reauthFields }), req.body);
  const dr = await DeletionRequest.findById(req.params.id);
  if (!dr || dr.state !== 'requested') throw errors.invalidState('La solicitud no está pendiente de aprobación.');
  const doc = await Document.findById(dr.documentId);
  if (body.confirmCode.trim().toUpperCase() !== doc.code) throw errors.validation([{ path: 'confirmCode', message: 'El código escrito no coincide con el documento' }]);
  const rule = await twoAdminRule();
  const isRequester = String(dr.requestedBy) === String(req.user._id);
  if (rule.twoAdmins && isRequester) throw errors.forbidden('La aprobación debe hacerla un administrador distinto al solicitante.');
  if (!rule.twoAdmins && isRequester && Date.now() - dr.createdAt.getTime() < 24 * 3600_000) {
    throw errors.invalidState('Con un solo administrador, la segunda confirmación debe hacerse al menos 24 h después de la solicitud.');
  }
  await consumeReauth(req, body, 'deletion.approve', String(dr._id));
  dr.approvals.push({ userId: req.user._id, at: new Date() });
  dr.state = 'scheduled';
  dr.purgeAt = addDays(new Date(), rule.softDeleteDays);
  await dr.save();
  doc.status = 'scheduled_purge';
  doc.deletion = { ...doc.deletion.toObject(), state: 'scheduled' };
  await doc.save();
  await audit({ ...act(req), action: 'document.deletion_approved', target: { type: 'document', id: doc._id }, details: { requestId: String(dr._id), purgeAt: dr.purgeAt } });
  res.json({ state: dr.state, purgeAt: dr.purgeAt });
});

async function backToPrevious(doc) {
  doc.status = doc.deletion?.previousStatus || 'ready';
  doc.deletion = null;
  await doc.save();
}

operationsRouter.post('/deletions/:id/reject', async (req, res) => {
  const body = parse(z.object({ note: z.string().trim().max(500).optional() }), req.body);
  const dr = await DeletionRequest.findById(req.params.id);
  if (!dr || dr.state !== 'requested') throw errors.invalidState('La solicitud no está pendiente.');
  const doc = await Document.findById(dr.documentId);
  dr.state = 'rejected';
  dr.rejectedBy = req.user._id;
  await dr.save();
  await backToPrevious(doc);
  await audit({ ...act(req), action: 'document.deletion_rejected', target: { type: 'document', id: doc._id }, details: { requestId: String(dr._id), note: body.note || null } });
  res.json({ state: dr.state });
});

operationsRouter.post('/deletions/:id/restore', async (req, res) => {
  const body = parse(z.object(reauthFields), req.body);
  const dr = await DeletionRequest.findById(req.params.id);
  if (!dr || dr.state !== 'scheduled') throw errors.invalidState('Solo se pueden restaurar eliminaciones programadas.');
  await consumeReauth(req, body, 'deletion.restore', String(dr._id));
  const doc = await Document.findById(dr.documentId);
  dr.state = 'restored';
  await dr.save();
  await backToPrevious(doc);
  await audit({ ...act(req), action: 'document.deletion_restored', target: { type: 'document', id: doc._id }, details: { requestId: String(dr._id) } });
  res.json({ state: dr.state });
});
