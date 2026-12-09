// Admin: users, positions, areas, signature roles, document types (spec FR-ADM-01..04, FR-ADM-10, FR-SIGN-10).
import { Router } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { Area, Position, User, SignatureRole, DocumentType, SignatureSlot, Document, Session, Z_REGEX, ROLE_KEY_REGEX } from '../../db/models.js';
import { parse, errors, AppError } from '../../lib/errors.js';
import { audit, actors } from '../../audit/audit.js';
import { resolveRole } from '../documents/roles.js';
import { slotIsBeingSigned } from '../documents/service.js';
import { notifySlotAssigned } from '../../notifications/events.js';
import { assertNotSystemAccount } from '../auth/systemAdmin.js';

export const referenceRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const oid = z.string().refine((v) => mongoose.isValidObjectId(v), 'id inválido');
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const act = (req) => ({ actor: actors.user(req.user), ip: req.ip });

async function auditChange(req, action, target, details = {}) {
  await audit({ ...act(req), action, target, details });
}

// ---------------------------------------------------------------- areas & positions (FR-ADM-02)
const areaSchema = z.object({ code: z.string().trim().min(1).max(30), name: z.string().trim().min(2).max(100), active: z.boolean().optional() });
referenceRouter.get('/areas', async (_req, res) => res.json(await Area.find().sort({ name: 1 }).lean()));
referenceRouter.post('/areas', async (req, res) => {
  const a = await Area.create(parse(areaSchema, req.body));
  await auditChange(req, 'area.created', { type: 'area', id: a._id }, { code: a.code });
  res.status(201).json(a);
});
referenceRouter.put('/areas/:id', async (req, res) => {
  const a = await Area.findByIdAndUpdate(req.params.id, parse(areaSchema.partial(), req.body), { returnDocument: 'after', runValidators: true });
  if (!a) throw errors.notFound();
  await auditChange(req, 'area.updated', { type: 'area', id: a._id }, req.body);
  res.json(a);
});

const positionSchema = z.object({ code: z.string().trim().min(1).max(30), title: z.string().trim().min(2).max(120), areaId: oid.nullable().optional(), active: z.boolean().optional() });
referenceRouter.get('/positions', async (_req, res) => res.json(await Position.find().populate('areaId', 'name code').sort({ title: 1 }).lean()));
referenceRouter.post('/positions', async (req, res) => {
  const p = await Position.create(parse(positionSchema, req.body));
  await auditChange(req, 'position.created', { type: 'position', id: p._id }, { code: p.code });
  res.status(201).json(p);
});
referenceRouter.put('/positions/:id', async (req, res) => {
  const p = await Position.findByIdAndUpdate(req.params.id, parse(positionSchema.partial(), req.body), { returnDocument: 'after', runValidators: true });
  if (!p) throw errors.notFound();
  await auditChange(req, 'position.updated', { type: 'position', id: p._id }, req.body);
  res.json(p);
});

// ---------------------------------------------------------------- users (FR-ADM-01, FR-AUTH-07)
const userSchema = z.object({
  z: z.string().trim().toUpperCase().regex(Z_REGEX, 'Z inválida'),
  fullName: z.string().trim().min(3).max(120),
  email: z.string().trim().toLowerCase().email(),
  teamsUpn: z.string().trim().toLowerCase().min(3).optional(),
  positionId: oid,
  areaId: oid,
  managerUserId: oid.nullable().optional(),
  globalRole: z.enum(['admin', 'user']).optional(),
  active: z.boolean().optional(),
});

const userDto = (u) => ({
  id: u._id,
  z: u.z,
  fullName: u.fullName,
  email: u.email,
  teamsUpn: u.teamsUpn,
  position: u.positionId ? { id: u.positionId._id, code: u.positionId.code, title: u.positionId.title } : null,
  area: u.areaId ? { id: u.areaId._id, code: u.areaId.code, name: u.areaId.name } : null,
  manager: u.managerUserId ? { id: u.managerUserId._id, z: u.managerUserId.z, fullName: u.managerUserId.fullName } : null,
  globalRole: u.globalRole,
  active: u.active,
  mustSetPin: u.mustSetPin,
  pinLocked: Boolean(u.pinAdminLocked || (u.pinLockedUntil && u.pinLockedUntil > new Date())),
  pinAdminLocked: u.pinAdminLocked,
  hasSignature: Boolean(u.signatureImage),
  systemAccount: Boolean(u.systemAccount),
  createdAt: u.createdAt,
});

const populateUser = (q) => q.populate('positionId', 'code title').populate('areaId', 'code name').populate('managerUserId', 'z fullName');

referenceRouter.get('/users', async (req, res) => {
  const q = parse(z.object({ q: z.string().max(80).optional(), active: z.enum(['true', 'false']).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
  const filter = {};
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ z: rx }, { fullName: rx }, { email: rx }];
  }
  if (q.active) filter.active = q.active === 'true';
  const [total, users] = await Promise.all([
    User.countDocuments(filter),
    populateUser(User.find(filter).sort({ fullName: 1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize)).lean(),
  ]);
  res.json({ total, items: users.map(userDto) });
});

referenceRouter.post('/users', async (req, res) => {
  const body = parse(userSchema, req.body);
  const u = await User.create({ ...body, teamsUpn: body.teamsUpn || body.email, mustSetPin: true });
  await auditChange(req, 'user.created', { type: 'user', id: u._id }, { z: u.z, globalRole: u.globalRole });
  res.status(201).json(userDto(await populateUser(User.findById(u._id)).lean()));
});

/** Loads the target user and refuses the protected system account (403) before any change. */
async function loadEditableUser(id) {
  if (!mongoose.isValidObjectId(id)) throw errors.notFound();
  const target = await User.findById(id, { systemAccount: 1 }).lean();
  if (!target) throw errors.notFound();
  assertNotSystemAccount(target);
  return target;
}

referenceRouter.put('/users/:id', async (req, res) => {
  const body = parse(userSchema.partial(), req.body);
  await loadEditableUser(req.params.id);
  if (String(req.params.id) === String(req.user._id) && (body.active === false || body.globalRole === 'user')) {
    throw errors.invalidState('No puedes quitarte el rol de administrador ni desactivarte a ti mismo.');
  }
  const u = await User.findOneAndUpdate({ _id: req.params.id, systemAccount: { $ne: true } }, body, { returnDocument: 'after', runValidators: true });
  if (!u) throw errors.notFound();
  if (body.active === false) await Session.deleteMany({ userId: u._id });
  await auditChange(req, 'user.updated', { type: 'user', id: u._id }, { fields: Object.keys(body) });
  res.json(userDto(await populateUser(User.findById(u._id)).lean()));
});

referenceRouter.post('/users/:id/reset-pin', async (req, res) => {
  const body = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  await loadEditableUser(req.params.id);
  const u = await User.findOneAndUpdate(
    { _id: req.params.id, systemAccount: { $ne: true } },
    { $set: { pinHash: null, mustSetPin: true, pinFailedCount: 0, pinLockedUntil: null, pinLockouts: [], pinAdminLocked: false } },
    { returnDocument: 'after' },
  );
  if (!u) throw errors.notFound();
  await Session.deleteMany({ userId: u._id });
  await auditChange(req, 'pin.reset_by_admin', { type: 'user', id: u._id }, { reason: body.reason });
  res.json({ ok: true });
});

// Bulk import from CSV/XLSX: Z, name, email, Teams UPN, position code, area code, manager Z.
function parseCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

async function readSheet(file) {
  const name = file.originalname.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) return parseCsv(file.buffer.toString('utf8').replace(/^﻿/, ''));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.buffer);
  const ws = wb.worksheets[0];
  const rows = [];
  ws.eachRow((r) => rows.push((r.values || []).slice(1).map((v) => (v && typeof v === 'object' ? (v.text ?? v.result ?? '') : (v ?? '')).toString())));
  return rows;
}

const HEADER_ALIASES = {
  z: ['z', 'numero z', 'número z', 'employee', 'zid'],
  fullName: ['name', 'nombre', 'full name', 'nombre completo', 'fullname'],
  email: ['email', 'correo', 'e-mail', 'mail'],
  teamsUpn: ['teams upn', 'upn', 'teams', 'teamsupn'],
  positionCode: ['position code', 'position', 'puesto', 'codigo puesto', 'código puesto'],
  areaCode: ['area code', 'area', 'área', 'codigo area', 'código área'],
  managerZ: ['manager z', 'manager', 'jefe', 'jefe z', 'z jefe'],
};

referenceRouter.post('/users/import', upload.single('file'), async (req, res) => {
  if (!req.file) throw errors.validation([{ path: 'file', message: 'Falta el archivo' }]);
  const dryRun = String(req.query.dryRun || req.body?.dryRun) === 'true';
  const rows = await readSheet(req.file);
  if (rows.length < 2) throw errors.validation([{ path: 'file', message: 'El archivo no tiene filas de datos' }]);
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = Object.fromEntries(Object.entries(HEADER_ALIASES).map(([k, names]) => [k, header.findIndex((h) => names.includes(h))]));
  const missing = ['z', 'fullName', 'email', 'positionCode', 'areaCode'].filter((k) => col[k] < 0);
  if (missing.length) throw errors.validation([{ path: 'header', message: `Faltan columnas: ${missing.join(', ')}` }]);

  const [positions, areas, protectedZ] = await Promise.all([
    Position.find().lean(),
    Area.find().lean(),
    User.distinct('z', { systemAccount: true }),
  ]);
  const report = { created: 0, updated: 0, errors: [], dryRun };
  const parsed = [];
  rows.slice(1).forEach((r, i) => {
    const get = (k) => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');
    const rowNo = i + 2;
    const rec = { z: get('z').toUpperCase(), fullName: get('fullName'), email: get('email').toLowerCase(), teamsUpn: (get('teamsUpn') || get('email')).toLowerCase(), positionCode: get('positionCode').toUpperCase(), areaCode: get('areaCode').toUpperCase(), managerZ: get('managerZ').toUpperCase() };
    const pos = positions.find((p) => p.code === rec.positionCode);
    const area = areas.find((a) => a.code === rec.areaCode);
    const problems = [];
    if (!Z_REGEX.test(rec.z)) problems.push('Z inválida');
    if (protectedZ.includes(rec.z)) problems.push('cuenta protegida, no se puede modificar');
    if (rec.fullName.length < 3) problems.push('nombre inválido');
    if (!/^\S+@\S+\.\S+$/.test(rec.email)) problems.push('correo inválido');
    if (!pos) problems.push(`puesto ${rec.positionCode} no existe`);
    if (!area) problems.push(`área ${rec.areaCode} no existe`);
    if (problems.length) report.errors.push({ row: rowNo, z: rec.z, message: problems.join('; ') });
    else parsed.push({ ...rec, rowNo, positionId: pos._id, areaId: area._id });
  });

  if (!dryRun) {
    for (const rec of parsed) {
      try {
        const existing = await User.findOne({ z: rec.z });
        const fields = { fullName: rec.fullName, email: rec.email, teamsUpn: rec.teamsUpn, positionId: rec.positionId, areaId: rec.areaId };
        if (existing) {
          await User.updateOne({ _id: existing._id }, { $set: fields }, { runValidators: true });
          report.updated += 1;
        } else {
          await User.create({ z: rec.z, ...fields, mustSetPin: true });
          report.created += 1;
        }
      } catch (err) {
        report.errors.push({ row: rec.rowNo, z: rec.z, message: err.code === 11000 ? 'correo duplicado' : err.message });
      }
    }
    for (const rec of parsed.filter((p) => p.managerZ)) {
      const mgr = await User.findOne({ z: rec.managerZ }, { _id: 1 }).lean();
      if (!mgr) report.errors.push({ row: rec.rowNo, z: rec.z, message: `jefe ${rec.managerZ} no existe` });
      else await User.updateOne({ z: rec.z, systemAccount: { $ne: true } }, { $set: { managerUserId: mgr._id } });
    }
    await auditChange(req, 'user.imported', { type: 'user', id: null }, { created: report.created, updated: report.updated, errors: report.errors.length });
  } else {
    for (const rec of parsed) (await User.exists({ z: rec.z })) ? (report.updated += 1) : (report.created += 1);
  }
  res.json(report);
});

// ---------------------------------------------------------------- signature roles (FR-ADM-03, FR-SIGN-09)
const roleBase = z.object({
    key: z.string().regex(ROLE_KEY_REGEX, 'Clave inválida (a-z, 0-9, _)'),
    label: z.string().trim().min(2).max(120),
    holderUserId: oid,
    delegateUserId: oid.nullable().optional(),
    delegateFrom: z.coerce.date().nullable().optional(),
    delegateUntil: z.coerce.date().nullable().optional(),
    active: z.boolean().optional(),
});
const roleSchema = roleBase.refine((r) => !r.delegateUserId || (r.delegateFrom && r.delegateUntil && r.delegateFrom < r.delegateUntil), {
    message: 'La delegación requiere fechas de inicio y fin válidas',
    path: ['delegateUntil'],
  });

/** Pending slots whose resolved user no longer matches the role's current resolution (FR-ADM-10). */
async function staleSlots(roleKey) {
  const filter = { status: 'pending', ...(roleKey ? { roleKey } : { roleKey: { $not: /^@/ } }) };
  const slots = await SignatureSlot.find(filter).lean();
  const out = [];
  for (const s of slots) {
    const doc = await Document.findById(s.documentId, { code: 1, title: 1, ownerUserId: 1, status: 1 }).lean();
    if (!doc || doc.status !== 'pending') continue;
    let current = null;
    try {
      current = (await resolveRole(s.roleKey, doc)).user;
    } catch {
      /* unresolvable */
    }
    const assigned = await User.findById(s.resolvedUserId, { z: 1, fullName: 1, active: 1 }).lean();
    if (!current || String(current._id) !== String(s.resolvedUserId) || !assigned?.active) {
      out.push({
        slotId: s._id,
        roleKey: s.roleKey,
        document: { id: doc._id, code: doc.code, title: doc.title },
        assigned: assigned ? { z: assigned.z, fullName: assigned.fullName, active: assigned.active } : null,
        currentHolder: current ? { id: current._id, z: current.z, fullName: current.fullName } : null,
        requestedAt: s.requestedAt,
      });
    }
  }
  return out;
}

referenceRouter.get('/roles', async (_req, res) => {
  const roles = await SignatureRole.find().populate('holderUserId', 'z fullName active').populate('delegateUserId', 'z fullName').sort({ label: 1 }).lean();
  const pending = await SignatureSlot.aggregate([{ $match: { status: 'pending' } }, { $group: { _id: '$roleKey', n: { $sum: 1 } } }]);
  const stale = await staleSlots();
  res.json(
    roles.map((r) => ({
      id: r._id,
      key: r.key,
      label: r.label,
      active: r.active,
      holder: r.holderUserId ? { id: r.holderUserId._id, z: r.holderUserId.z, fullName: r.holderUserId.fullName, active: r.holderUserId.active } : null,
      delegate: r.delegateUserId ? { id: r.delegateUserId._id, z: r.delegateUserId.z, fullName: r.delegateUserId.fullName } : null,
      delegateFrom: r.delegateFrom,
      delegateUntil: r.delegateUntil,
      pendingSlots: pending.find((p) => p._id === r.key)?.n || 0,
      staleSlots: stale.filter((s) => s.roleKey === r.key).length,
    })),
  );
});

referenceRouter.post('/roles', async (req, res) => {
  const r = await SignatureRole.create(parse(roleSchema, req.body));
  await auditChange(req, 'role.created', { type: 'role', id: r._id }, { key: r.key, holderUserId: String(r.holderUserId) });
  res.status(201).json(r);
});

referenceRouter.put('/roles/:id', async (req, res) => {
  const body = parse(roleBase.omit({ key: true }).partial(), req.body);
  const r = await SignatureRole.findById(req.params.id);
  if (!r) throw errors.notFound();
  Object.assign(r, body);
  if (r.delegateUserId && !(r.delegateFrom && r.delegateUntil && r.delegateFrom < r.delegateUntil)) {
    throw errors.validation([{ path: 'delegateUntil', message: 'La delegación requiere fechas válidas' }]);
  }
  if (!r.delegateUserId) {
    r.delegateFrom = null;
    r.delegateUntil = null;
  }
  await r.save();
  await auditChange(req, 'role.updated', { type: 'role', id: r._id }, { key: r.key, fields: Object.keys(body) });
  res.json({ ...r.toObject(), staleSlots: (await staleSlots(r.key)).length });
});

referenceRouter.get('/slots/stale', async (req, res) => res.json(await staleSlots(req.query.roleKey ? String(req.query.roleKey) : undefined)));

/** Reassign a pending slot to another user (FR-SIGN-10). */
async function reassign(req, slotId, userId, reason) {
  const slot = await SignatureSlot.findById(slotId);
  if (!slot || slot.status !== 'pending') throw errors.invalidState('Solo se pueden reasignar firmas pendientes.');
  if (slotIsBeingSigned(slot)) throw errors.invalidState('La firma se está procesando.');
  const target = await User.findOne({ _id: userId, active: true });
  if (!target) throw new AppError(422, 'UNKNOWN_USER', 'El usuario destino no existe o está inactivo.');
  const from = slot.resolvedUserId;
  slot.resolvedUserId = target._id;
  slot.remindersSent = 0;
  slot.lastReminderAt = null;
  await slot.save();
  await audit({ ...act(req), action: 'slot.reassigned', target: { type: 'document', id: slot.documentId }, details: { slotId: String(slot._id), from: String(from), to: String(target._id), reason } });
  const doc = await Document.findById(slot.documentId);
  await notifySlotAssigned(doc, slot);
  return slot;
}

referenceRouter.post('/slots/:slotId/reassign', async (req, res) => {
  const body = parse(z.object({ userId: oid, reason: z.string().trim().min(5).max(300) }), req.body);
  const slot = await reassign(req, req.params.slotId, body.userId, body.reason);
  res.json({ ok: true, slotId: slot._id });
});

referenceRouter.post('/slots/reassign-stale', async (req, res) => {
  const body = parse(z.object({ roleKey: z.string().optional(), reason: z.string().trim().min(5).max(300) }), req.body);
  const list = await staleSlots(body.roleKey);
  let done = 0;
  const failed = [];
  for (const s of list) {
    if (!s.currentHolder) {
      failed.push({ slotId: s.slotId, message: 'El rol no tiene titular activo' });
      continue;
    }
    try {
      await reassign(req, s.slotId, s.currentHolder.id, body.reason);
      done += 1;
    } catch (err) {
      failed.push({ slotId: s.slotId, message: err.message });
    }
  }
  res.json({ reassigned: done, failed });
});

// ---------------------------------------------------------------- document types (FR-ADM-04)
const typeSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,40}$/),
  name: z.string().trim().min(2).max(120),
  defaultExpiryDays: z.number().int().min(1).max(90).optional(),
  reminderEveryHours: z.number().int().min(1).max(720).optional(),
  maxReminders: z.number().int().min(0).max(20).optional(),
  requiresNom151: z.boolean().optional(),
  active: z.boolean().optional(),
});
referenceRouter.get('/document-types', async (_req, res) => res.json(await DocumentType.find().sort({ name: 1 }).lean()));
referenceRouter.post('/document-types', async (req, res) => {
  const t = await DocumentType.create(parse(typeSchema, req.body));
  await auditChange(req, 'document_type.created', { type: 'documentType', id: t._id }, { code: t.code });
  res.status(201).json(t);
});
referenceRouter.put('/document-types/:id', async (req, res) => {
  const t = await DocumentType.findByIdAndUpdate(req.params.id, parse(typeSchema.omit({ code: true }).partial(), req.body), { returnDocument: 'after', runValidators: true });
  if (!t) throw errors.notFound();
  await auditChange(req, 'document_type.updated', { type: 'documentType', id: t._id }, req.body);
  res.json(t);
});
