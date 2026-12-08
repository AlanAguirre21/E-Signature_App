// Integration API for calling apps (spec §19). Base path /api/v1.
import express, { Router } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import fs from 'node:fs';
import path from 'node:path';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { App, Document, DocumentVersion, IdempotencyKey, SignatureRole, SignatureSlot, User } from '../../db/models.js';
import { AppError, errors, parse } from '../../lib/errors.js';
import { sha256 } from '../../lib/crypto.js';
import { audit, actors } from '../../audit/audit.js';
import { config } from '../../config/index.js';
import { readFile } from '../../storage/files.js';
import { createDocument, createSlots, cancelSlot, cancelDocument, slotPayload, assertDownloadable } from '../documents/service.js';
import { downloadFilename, contentDisposition } from '../documents/format.js';

export const integrationRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024, files: 1 } });
const KEY_REGEX = /^esk_live_[0-9A-Za-z]{40}$/;

// ---------------------------------------------------------------- public
integrationRouter.get('/health', async (_req, res) => {
  const dbOk = mongoose.connection.readyState === 1;
  res.status(dbOk ? 200 : 503).json({ status: dbOk ? 'ok' : 'degraded', db: dbOk, time: new Date().toISOString() });
});

const openapiPath = path.resolve(config.backendRoot, '..', 'docs', 'openapi.yaml');
integrationRouter.get('/docs', (_req, res) => {
  if (!fs.existsSync(openapiPath)) throw errors.notFound();
  res.type('text/yaml').send(fs.readFileSync(openapiPath));
});

// ---------------------------------------------------------------- auth (spec §19.1)
async function apiKeyAuth(req, _res, next) {
  const m = /^Bearer\s+(\S+)$/.exec(req.get('authorization') || '');
  if (!m || !KEY_REGEX.test(m[1])) throw errors.unauthorized('Missing or invalid API key.');
  const h = sha256(m[1]);
  const now = new Date();
  const app = await App.findOne({ active: true, $or: [{ apiKeyHash: h }, { previousKeyHash: h, previousKeyValidUntil: { $gt: now } }] });
  if (!app) throw errors.unauthorized('Missing or invalid API key.');
  req.apiApp = app;
  next();
}

integrationRouter.use(apiKeyAuth);
integrationRouter.use(
  rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `app:${req.apiApp._id}`,
    handler: (_req, res) => {
      res.set('Retry-After', '60');
      throw errors.rateLimited('Rate limit exceeded (60 requests/min).');
    },
  }),
);
// Every call is audited (spec §19.1).
integrationRouter.use((req, res, next) => {
  res.on('finish', () => {
    audit({
      actor: actors.app(req.apiApp),
      action: 'api.request',
      target: { type: 'app', id: req.apiApp._id },
      details: { method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode },
      ip: req.ip,
    }).catch((err) => req.log?.error({ err }, 'audit failed'));
  });
  next();
});
integrationRouter.use(express.json({ limit: '1mb' }));

async function ownDoc(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw errors.notFound('Document not found.');
  const doc = await Document.findOne({ _id: req.params.id, 'source.appId': req.apiApp._id });
  if (!doc || doc.status === 'purged') throw errors.notFound('Document not found.');
  return doc;
}

const appActor = (req) => actors.app(req.apiApp);

/** Response shape of spec §19.4. */
async function documentResource(doc) {
  const slots = await SignatureSlot.find({ documentId: doc._id }).sort({ requestedAt: 1 });
  const versions = await DocumentVersion.find({ documentId: doc._id }).sort({ number: 1 }).lean();
  return {
    documentId: String(doc._id),
    code: doc.code,
    title: doc.title,
    typeCode: doc.typeCode,
    externalRef: doc.source?.externalRef || null,
    status: doc.status,
    currentVersion: doc.currentVersion,
    expiresAt: doc.expiresAt,
    failure: doc.failure ? { code: doc.failure.code, message: doc.failure.message, details: doc.failure.details || null } : null,
    anchors: doc.anchors.map((a) => ({ key: a.key, page: a.page })),
    slots: await Promise.all(slots.map(slotPayload)),
    versions: versions.map((v) => ({ number: v.number, sha256: v.sha256, cause: v.cause, createdAt: v.createdAt })),
    links: { self: `/api/v1/documents/${doc._id}`, portal: `${config.publicBaseUrl}/d/${doc.code}` },
  };
}

// ---------------------------------------------------------------- create (spec §19.3)
const metaSchema = z.object({
  title: z.string().trim().min(3).max(200),
  typeCode: z.string().min(2).max(40),
  externalRef: z.string().trim().min(1).max(120).optional(),
  ownerZ: z.string().trim().toUpperCase().optional(),
  slots: z.union([z.literal('auto'), z.array(z.object({ anchor: z.string().min(5).max(120) })).max(50)]).default('auto'),
  expiresInDays: z.number().int().min(1).max(90).optional(),
});

integrationRouter.post('/documents', upload.single('file'), async (req, res) => {
  const idemKey = req.get('idempotency-key');
  if (!idemKey || !/^[0-9A-Za-z-_]{8,100}$/.test(idemKey)) {
    throw errors.validation([{ path: 'Idempotency-Key', message: 'Header Idempotency-Key is required (UUID).' }]);
  }
  if (!req.file) throw errors.validation([{ path: 'file', message: 'file part is required' }]);
  let metaRaw;
  try {
    metaRaw = JSON.parse(req.body.meta || '');
  } catch {
    throw errors.validation([{ path: 'meta', message: 'meta must be a JSON string' }]);
  }
  const meta = parse(metaSchema, metaRaw);
  const requestHash = sha256(`${JSON.stringify(meta)}|${sha256(req.file.buffer)}`);

  // Idempotency (spec FR-INT-02): reserve the key first; replays get the stored response.
  try {
    await IdempotencyKey.create({ appId: req.apiApp._id, key: idemKey, requestHash });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const prev = await IdempotencyKey.findOne({ appId: req.apiApp._id, key: idemKey }).lean();
    if (prev.requestHash !== requestHash) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Same Idempotency-Key was used with a different request.');
    if (!prev.status) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'A request with this Idempotency-Key is still being processed.');
    return res.status(prev.status).json(prev.response);
  }

  try {
    const typeCode = meta.typeCode.toUpperCase();
    if (!req.apiApp.allowedDocTypes.includes(typeCode)) {
      throw new AppError(403, 'DOC_TYPE_NOT_ALLOWED', `This app is not allowed to create documents of type ${typeCode}.`);
    }
    if (meta.externalRef && (await Document.exists({ 'source.appId': req.apiApp._id, 'source.externalRef': meta.externalRef }))) {
      throw new AppError(409, 'EXTERNAL_REF_EXISTS', `A document with externalRef ${meta.externalRef} already exists for this app.`);
    }
    let ownerUserId = null;
    if (meta.ownerZ) {
      const owner = await User.findOne({ z: meta.ownerZ, active: true }, { _id: 1 }).lean();
      if (!owner) throw new AppError(422, 'UNKNOWN_USER', `No active user with Z ${meta.ownerZ}.`);
      ownerUserId = owner._id;
    }
    const doc = await createDocument({
      buffer: req.file.buffer,
      filename: Buffer.from(req.file.originalname || 'document', 'latin1').toString('utf8'),
      title: meta.title,
      typeCode,
      ownerUserId,
      source: { kind: 'api', appId: req.apiApp._id, externalRef: meta.externalRef },
      expiresInDays: meta.expiresInDays,
      slotsRequest: meta.slots === 'auto' ? 'auto' : meta.slots.map((s) => s.anchor),
      actor: appActor(req),
      ip: req.ip,
    });
    const response = {
      documentId: String(doc._id),
      code: doc.code,
      status: doc.status,
      links: { self: `/api/v1/documents/${doc._id}`, portal: `${config.publicBaseUrl}/d/${doc.code}` },
    };
    await IdempotencyKey.updateOne({ appId: req.apiApp._id, key: idemKey }, { $set: { status: 202, response } });
    res.status(202).json(response);
  } catch (err) {
    // Failed requests release the key so the app can retry with a corrected request.
    await IdempotencyKey.deleteOne({ appId: req.apiApp._id, key: idemKey });
    throw err;
  }
});

// ---------------------------------------------------------------- read
integrationRouter.get('/documents', async (req, res) => {
  const q = parse(
    z.object({
      externalRef: z.string().optional(),
      status: z.string().optional(),
      updatedSince: z.coerce.date().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      cursor: z.string().optional(),
    }),
    req.query,
  );
  const filter = { 'source.appId': req.apiApp._id, status: { $ne: 'purged' } };
  if (q.externalRef) filter['source.externalRef'] = q.externalRef;
  if (q.status) filter.status = q.status;
  if (q.updatedSince) filter.updatedAt = { $gte: q.updatedSince };
  if (q.cursor) {
    if (!mongoose.isValidObjectId(q.cursor)) throw errors.validation([{ path: 'cursor', message: 'invalid cursor' }]);
    filter._id = { $lt: new mongoose.Types.ObjectId(q.cursor) };
  }
  const docs = await Document.find(filter).sort({ _id: -1 }).limit(q.limit + 1);
  const page = docs.slice(0, q.limit);
  res.json({
    items: page.map((d) => ({
      documentId: String(d._id),
      code: d.code,
      title: d.title,
      typeCode: d.typeCode,
      externalRef: d.source?.externalRef || null,
      status: d.status,
      currentVersion: d.currentVersion,
      updatedAt: d.updatedAt,
    })),
    nextCursor: docs.length > q.limit ? String(page.at(-1)._id) : null,
  });
});

integrationRouter.get('/documents/:id', async (req, res) => {
  res.json(await documentResource(await ownDoc(req)));
});

// ---------------------------------------------------------------- slots and cancel
integrationRouter.post('/documents/:id/slots', async (req, res) => {
  const body = parse(z.object({ slots: z.array(z.object({ anchor: z.string() })).min(1).max(50) }), req.body);
  const doc = await ownDoc(req);
  const slots = await createSlots(doc, body.slots.map((s) => s.anchor), { type: 'app', id: String(req.apiApp._id) }, { actor: appActor(req), ip: req.ip });
  res.status(201).json({ slots: await Promise.all(slots.map(slotPayload)) });
});

integrationRouter.delete('/documents/:id/slots/:slotId', async (req, res) => {
  const doc = await ownDoc(req);
  if (!mongoose.isValidObjectId(req.params.slotId)) throw errors.notFound('Slot not found.');
  const slot = await cancelSlot(doc, req.params.slotId, { actor: appActor(req), ip: req.ip });
  res.json({ slot: await slotPayload(slot) });
});

integrationRouter.post('/documents/:id/cancel', async (req, res) => {
  const body = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  const doc = await ownDoc(req);
  await cancelDocument(doc, body.reason, { actor: appActor(req), ip: req.ip });
  res.json(await documentResource(doc));
});

// ---------------------------------------------------------------- files
async function sendVersion(res, doc, n) {
  assertDownloadable(doc);
  const v = await DocumentVersion.findOne({ documentId: doc._id, number: n }).lean();
  if (!v) throw errors.notFound('Version not found.');
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': contentDisposition(downloadFilename(doc, n)),
    'X-ESig-Version': String(n),
    'X-ESig-SHA256': v.sha256,
    ETag: `"${v.sha256}"`,
  });
  res.send(await readFile(v.path));
}

integrationRouter.get('/documents/:id/versions/:n/file', async (req, res) => {
  const doc = await ownDoc(req);
  await sendVersion(res, doc, Number.parseInt(req.params.n, 10));
});

integrationRouter.get('/documents/:id/file', async (req, res) => {
  const doc = await ownDoc(req);
  await sendVersion(res, doc, doc.currentVersion);
});

integrationRouter.get('/documents/:id/original', async (req, res) => {
  const doc = await ownDoc(req);
  if (doc.status === 'scheduled_purge') throw errors.invalidState('Downloads are blocked: document scheduled for deletion.');
  const ext = doc.original.mime === 'application/pdf' ? 'pdf' : 'docx';
  res.set({ 'Content-Type': doc.original.mime, 'Content-Disposition': contentDisposition(`${doc.code}_original.${ext}`), 'X-ESig-SHA256': doc.original.sha256 });
  res.send(await readFile(doc.original.path));
});

// ---------------------------------------------------------------- roles
integrationRouter.get('/roles', async (_req, res) => {
  const roles = await SignatureRole.find({ active: true }, { key: 1, label: 1 }).sort({ key: 1 }).lean();
  res.json({ roles: [...roles.map((r) => ({ key: r.key, label: r.label })), { key: '@owner', label: 'Solicitante' }, { key: '@manager', label: 'Jefe directo' }] });
});

integrationRouter.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found.')));
