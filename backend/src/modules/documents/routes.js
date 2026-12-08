// Portal document endpoints (spec §10.3, §21).
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { PDFDocument } from 'pdf-lib';
import {
  Document,
  DocumentType,
  DocumentVersion,
  SignatureRole,
  SignatureSlot,
  AuditLog,
} from '../../db/models.js';
import { parse, errors } from '../../lib/errors.js';
import { audit, actors } from '../../audit/audit.js';
import { readFile } from '../../storage/files.js';
import { requireUser, requireCsrf } from '../auth/session.js';
import { BOX_LIMITS, manualAnchorKey } from '../../pdf/anchors.js';
import { assertKnownRoles } from './roles.js';
import { downloadFilename, contentDisposition } from './format.js';
import {
  createDocument,
  findDocForUser,
  assertCanManage,
  assertDownloadable,
  createSlots,
  cancelSlot,
  cancelDocument,
  documentDetail,
  isAdmin,
} from './service.js';

export const documentsRouter = Router();
documentsRouter.use(requireUser, requireCsrf);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024, files: 1 } });
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------- catalogs used by forms
documentsRouter.get('/catalog/document-types', async (_req, res) => {
  res.json(await DocumentType.find({ active: true }, { code: 1, name: 1, defaultExpiryDays: 1 }).sort({ name: 1 }).lean());
});

documentsRouter.get('/catalog/roles', async (_req, res) => {
  const roles = await SignatureRole.find({ active: true }, { key: 1, label: 1 }).sort({ label: 1 }).lean();
  res.json([...roles.map((r) => ({ key: r.key, label: r.label })), { key: '@owner', label: 'Solicitante' }, { key: '@manager', label: 'Jefe directo del solicitante' }]);
});

// ---------------------------------------------------------------- upload (FR-DOC-01/02)
documentsRouter.post('/documents', upload.single('file'), async (req, res) => {
  const body = parse(z.object({ title: z.string().trim().min(3).max(200), typeCode: z.string().min(2).max(40) }), req.body);
  if (!req.file) throw errors.validation([{ path: 'file', message: 'Falta el archivo' }]);
  const doc = await createDocument({
    buffer: req.file.buffer,
    filename: Buffer.from(req.file.originalname, 'latin1').toString('utf8'),
    title: body.title,
    typeCode: body.typeCode,
    ownerUserId: req.user._id,
    source: { kind: 'portal' },
    actor: actors.user(req.user),
    ip: req.ip,
  });
  res.status(202).json({ id: doc._id, code: doc.code, status: doc.status });
});

// ---------------------------------------------------------------- list (FR-DOC-10)
documentsRouter.get('/documents', async (req, res) => {
  const q = parse(
    z.object({
      scope: z.enum(['mine', 'assigned', 'involved', 'all']).default('involved'),
      status: z.string().optional(),
      type: z.string().optional(),
      q: z.string().max(100).optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }),
    req.query,
  );
  const filter = {};
  const user = req.user;
  if (q.scope === 'all') {
    if (!isAdmin(user)) throw errors.forbidden();
  } else {
    const assignedIds = q.scope === 'mine' ? [] : await SignatureSlot.distinct('documentId', { resolvedUserId: user._id });
    if (q.scope === 'mine') filter.ownerUserId = user._id;
    else if (q.scope === 'assigned') filter._id = { $in: assignedIds };
    else filter.$or = [{ ownerUserId: user._id }, { _id: { $in: assignedIds } }];
    filter.status = { $nin: ['scheduled_purge', 'purged'] };
  }
  if (q.status) filter.status = q.status.includes(',') ? { $in: q.status.split(',') } : q.status;
  if (q.type) filter.typeCode = q.type.toUpperCase();
  if (q.from || q.to) filter.createdAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$and = [{ $or: [{ title: rx }, { code: rx }, { 'source.externalRef': rx }] }];
  }
  const [total, docs] = await Promise.all([
    Document.countDocuments(filter),
    Document.find(filter, { anchors: 0 }).sort({ createdAt: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(),
  ]);
  const ids = docs.map((d) => d._id);
  const counts = await SignatureSlot.aggregate([
    { $match: { documentId: { $in: ids } } },
    { $group: { _id: { d: '$documentId', s: '$status' }, n: { $sum: 1 } } },
  ]);
  const types = await DocumentType.find({ code: { $in: [...new Set(docs.map((d) => d.typeCode))] } }, { code: 1, name: 1 }).lean();
  res.json({
    total,
    page: q.page,
    pageSize: q.pageSize,
    items: docs.map((d) => {
      const c = (s) => counts.find((x) => String(x._id.d) === String(d._id) && x._id.s === s)?.n || 0;
      return {
        id: d._id,
        code: d.code,
        title: d.title,
        typeCode: d.typeCode,
        typeName: types.find((t) => t.code === d.typeCode)?.name || d.typeCode,
        status: d.status,
        currentVersion: d.currentVersion,
        isOwner: String(d.ownerUserId) === String(user._id),
        signed: c('signed'),
        pending: c('pending'),
        createdAt: d.createdAt,
        expiresAt: d.expiresAt,
        completedAt: d.completedAt,
      };
    }),
  });
});

// ---------------------------------------------------------------- detail (FR-DOC-08)
documentsRouter.get('/documents/:id', async (req, res) => {
  const doc = await findDocForUser(req.params.id, req.user);
  res.json(await documentDetail(doc, req.user));
});

documentsRouter.get('/documents/:id/audit', async (req, res) => {
  const doc = await findDocForUser(req.params.id, req.user);
  assertCanManage(req.user, doc);
  const entries = await AuditLog.find({ 'target.type': 'document', 'target.id': String(doc._id) }).sort({ seq: 1 }).lean();
  res.json(entries.map((e) => ({ seq: e.seq, ts: e.ts, actor: e.actor, action: e.action, details: e.details })));
});

// ---------------------------------------------------------------- manual placement (FR-DOC-04)
documentsRouter.post('/documents/:id/anchors', async (req, res) => {
  const body = parse(
    z.object({
      anchors: z
        .array(
          z.object({
            roleKey: z.string().regex(/^@?[a-z0-9_]{2,40}$/),
            page: z.number().int().min(1),
            x: z.number(),
            y: z.number(),
            w: z.number().min(BOX_LIMITS.minW).max(BOX_LIMITS.maxW),
            h: z.number().min(BOX_LIMITS.minH).max(BOX_LIMITS.maxH),
          }),
        )
        .min(1)
        .max(30),
    }),
    req.body,
  );
  const doc = await findDocForUser(req.params.id, req.user);
  assertCanManage(req.user, doc);
  if (!['ready', 'pending', 'completed'].includes(doc.status)) throw errors.invalidState('El documento no admite nuevos lugares de firma en su estado actual.');
  await assertKnownRoles([...new Set(body.anchors.map((a) => a.roleKey))]);

  const pdf = await PDFDocument.load(await readFile(doc.workingPath), { updateMetadata: false });
  const added = [];
  for (const a of body.anchors) {
    if (a.page > pdf.getPageCount()) throw errors.validation([{ path: 'page', message: `La página ${a.page} no existe` }]);
    const { width, height } = pdf.getPage(a.page - 1).getSize();
    if (a.x < 0 || a.y < 0 || a.x + a.w > width || a.y + a.h > height) {
      throw errors.validation([{ path: 'anchors', message: `El recuadro queda fuera de la página ${a.page}` }]);
    }
    const n = doc.anchors.filter((x) => x.origin === 'manual' && x.roleKey === a.roleKey).length + 1;
    const anchor = { key: manualAnchorKey(a.roleKey, n), roleKey: a.roleKey, page: a.page, x: a.x, y: a.y, w: a.w, h: a.h, origin: 'manual' };
    doc.anchors.push(anchor);
    added.push(anchor);
  }
  await doc.save();
  await audit({ actor: actors.user(req.user), action: 'anchors.added', target: { type: 'document', id: doc._id }, details: { keys: added.map((a) => a.key) }, ip: req.ip });
  res.status(201).json({ anchors: added });
});

documentsRouter.delete('/documents/:id/anchors', async (req, res) => {
  const body = parse(z.object({ key: z.string().startsWith('{{manual:') }), req.body);
  const doc = await findDocForUser(req.params.id, req.user);
  assertCanManage(req.user, doc);
  if (await SignatureSlot.exists({ documentId: doc._id, anchorKey: body.key })) throw errors.invalidState('Ese recuadro ya tiene firmas solicitadas.');
  doc.anchors = doc.anchors.filter((a) => a.key !== body.key);
  await doc.save();
  await audit({ actor: actors.user(req.user), action: 'anchors.removed', target: { type: 'document', id: doc._id }, details: { key: body.key }, ip: req.ip });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- slots (FR-DOC-05/06/07)
documentsRouter.post('/documents/:id/slots', async (req, res) => {
  const body = parse(z.object({ anchors: z.array(z.string()).min(1).max(50) }), req.body);
  const doc = await findDocForUser(req.params.id, req.user);
  assertCanManage(req.user, doc);
  const slots = await createSlots(doc, body.anchors, { type: 'user', id: String(req.user._id) }, { actor: actors.user(req.user), ip: req.ip });
  res.status(201).json({ created: slots.map((s) => ({ id: s._id, anchorKey: s.anchorKey })) });
});

documentsRouter.delete('/documents/:id/slots/:slotId', async (req, res) => {
  const doc = await findDocForUser(req.params.id, req.user);
  assertCanManage(req.user, doc);
  await cancelSlot(doc, req.params.slotId, { actor: actors.user(req.user), ip: req.ip });
  res.json({ ok: true });
});

documentsRouter.post('/documents/:id/cancel', async (req, res) => {
  const body = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  const doc = await findDocForUser(req.params.id, req.user);
  assertCanManage(req.user, doc);
  await cancelDocument(doc, body.reason, { actor: actors.user(req.user), ip: req.ip });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- downloads (FR-DOC-09, D21)
async function sendVersion(req, res, doc, n) {
  assertDownloadable(doc);
  const v = await DocumentVersion.findOne({ documentId: doc._id, number: n }).lean();
  if (!v) throw errors.notFound('Versión no encontrada.');
  const bytes = await readFile(v.path);
  const filename = downloadFilename(doc, n);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': req.query.inline ? `inline; filename="${filename}"` : contentDisposition(filename),
    'X-ESig-Version': String(n),
    'X-ESig-SHA256': v.sha256,
    ETag: `"${v.sha256}"`,
    'Cache-Control': 'private, max-age=31536000, immutable',
  });
  if (!req.query.inline) {
    await audit({ actor: actors.user(req.user), action: 'document.downloaded', target: { type: 'document', id: doc._id }, details: { version: n }, ip: req.ip });
  }
  res.send(bytes);
}

documentsRouter.get('/documents/:id/versions/:n/file', async (req, res) => {
  const doc = await findDocForUser(req.params.id, req.user);
  await sendVersion(req, res, doc, Number.parseInt(req.params.n, 10));
});

documentsRouter.get('/documents/:id/file', async (req, res) => {
  const doc = await findDocForUser(req.params.id, req.user);
  await sendVersion(req, res, doc, doc.currentVersion);
});

documentsRouter.get('/documents/:id/original', async (req, res) => {
  const doc = await findDocForUser(req.params.id, req.user);
  if (['scheduled_purge', 'purged'].includes(doc.status)) throw errors.invalidState('Descargas bloqueadas.');
  const ext = doc.original.mime === 'application/pdf' ? 'pdf' : 'docx';
  res.set({ 'Content-Type': doc.original.mime, 'Content-Disposition': contentDisposition(`${doc.code}_original.${ext}`) });
  await audit({ actor: actors.user(req.user), action: 'document.original_downloaded', target: { type: 'document', id: doc._id }, ip: req.ip });
  res.send(await readFile(doc.original.path));
});
