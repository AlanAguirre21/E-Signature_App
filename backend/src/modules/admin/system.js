// Admin: audit viewer/export (FR-ADM-08), dashboard (FR-ADM-09), status (NFR-10), settings.
import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AuditLog, Document, IntegrityAlert, Settings, Signature, SignatureSlot, User, getSettings } from '../../db/models.js';
import { parse, errors } from '../../lib/errors.js';
import { audit, actors, verifyAuditChain } from '../../audit/audit.js';
import { config } from '../../config/index.js';
import { sealCertificateInfo } from '../../pdf/seal.js';
import { formatUi } from '../../lib/time.js';

export const systemRouter = Router();
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------- audit log
const auditQuery = z.object({
  action: z.string().max(80).optional(),
  actorZ: z.string().max(20).optional(),
  targetId: z.string().max(40).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

function auditFilter(q) {
  const f = {};
  if (q.action) f.action = new RegExp(`^${escapeRegex(q.action)}`);
  if (q.actorZ) f['actor.z'] = q.actorZ.toUpperCase();
  if (q.targetId) f['target.id'] = q.targetId;
  if (q.from || q.to) f.ts = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  return f;
}

systemRouter.get('/audit', async (req, res) => {
  const q = parse(auditQuery, req.query);
  const f = auditFilter(q);
  const [total, items] = await Promise.all([
    AuditLog.countDocuments(f),
    AuditLog.find(f).sort({ seq: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(),
  ]);
  res.json({ total, items: items.map(({ _id, __v, ...e }) => e) }); // eslint-disable-line no-unused-vars
});

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Neutralize spreadsheet formulas (CSV injection).
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

systemRouter.get('/audit/export.csv', async (req, res) => {
  const q = parse(auditQuery.omit({ page: true, pageSize: true }), req.query);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="audit-log.csv"' });
  res.write('﻿seq,ts_utc,ts_local,actor_type,actor_z,actor_id,action,target_type,target_id,ip,details,hash\n');
  const cursor = AuditLog.find(auditFilter(q)).sort({ seq: 1 }).lean().cursor();
  for await (const e of cursor) {
    res.write(
      `${[e.seq, e.ts.toISOString(), formatUi(e.ts), e.actor?.type, e.actor?.z, e.actor?.id, e.action, e.target?.type, e.target?.id, e.ip, e.details, e.hash].map(csvCell).join(',')}\n`,
    );
  }
  await audit({ actor: actors.user(req.user), action: 'audit.exported', target: { type: 'auditLog', id: null }, details: q, ip: req.ip });
  res.end();
});

systemRouter.post('/audit/verify', async (req, res) => {
  const result = await verifyAuditChain();
  await audit({ actor: actors.user(req.user), action: 'audit.verified', target: { type: 'auditLog', id: null }, details: result, ip: req.ip });
  res.json(result);
});

// ---------------------------------------------------------------- dashboard (FR-ADM-09)
systemRouter.get('/dashboard', async (_req, res) => {
  const now = new Date();
  const pendingDocs = await Document.find({ status: 'pending' }, { _id: 1, expiresAt: 1 }).lean();
  const pendingDocIds = pendingDocs.map((d) => d._id);
  const pendingSlots = await SignatureSlot.find({ status: 'pending', documentId: { $in: pendingDocIds } }, { resolvedUserId: 1, documentId: 1, requestedAt: 1 }).lean();
  const users = await User.find({ _id: { $in: pendingSlots.map((s) => s.resolvedUserId) } }, { areaId: 1 }).populate('areaId', 'name').lean();
  const byArea = {};
  for (const s of pendingSlots) {
    const area = users.find((u) => String(u._id) === String(s.resolvedUserId))?.areaId?.name || 'Sin área';
    byArea[area] = (byArea[area] || 0) + 1;
  }
  const soon = new Date(now.getTime() + 2 * 86400_000);
  const overdue = pendingSlots.filter((s) => {
    const d = pendingDocs.find((x) => String(x._id) === String(s.documentId));
    return d?.expiresAt && d.expiresAt < soon;
  }).length;

  const since = new Date(now.getTime() - 30 * 86400_000);
  const recentSigs = await Signature.find({ signedAt: { $gte: since } }, { slotId: 1, signedAt: 1 }).lean();
  const slots = await SignatureSlot.find({ _id: { $in: recentSigs.map((s) => s.slotId) } }, { requestedAt: 1 }).lean();
  const durations = recentSigs
    .map((s) => {
      const sl = slots.find((x) => String(x._id) === String(s.slotId));
      return sl ? (s.signedAt - sl.requestedAt) / 3600_000 : null;
    })
    .filter((x) => x !== null)
    .sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor(durations.length / 2)] : null;
  const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;

  const statusCounts = await Document.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
  const otpFailures = await AuditLog.countDocuments({ action: 'otp.delivery_failed', ts: { $gte: new Date(now.getTime() - 86400_000) } });

  res.json({
    pendingSlots: pendingSlots.length,
    overdueSlots: overdue,
    pendingByArea: Object.entries(byArea)
      .map(([area, n]) => ({ area, n }))
      .sort((a, b) => b.n - a.n),
    signingHours: { average: avg, median, samples: durations.length },
    signaturesLast30d: recentSigs.length,
    documentsByStatus: Object.fromEntries(statusCounts.map((s) => [s._id, s.n])),
    otpDeliveryFailures24h: otpFailures,
    openIntegrityAlerts: await IntegrityAlert.countDocuments({ resolvedAt: null }),
  });
});

// ---------------------------------------------------------------- status (NFR-10)
systemRouter.get('/status', async (_req, res) => {
  const db = mongoose.connection.db;
  const jobs = db.collection('agendaJobs');
  const [queued, failed, running] = await Promise.all([
    jobs.countDocuments({ nextRunAt: { $ne: null, $lte: new Date() }, lockedAt: null, repeatInterval: null }),
    jobs.countDocuments({ failedAt: { $ne: null }, failCount: { $gt: 0 }, repeatInterval: null }),
    jobs.countDocuments({ lockedAt: { $ne: null } }),
  ]);
  let disk = null;
  try {
    const s = await fs.statfs(config.dataDir);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    disk = { totalBytes: total, freeBytes: free, usedPct: Math.round(((total - free) / total) * 1000) / 10 };
  } catch {
    /* not supported */
  }
  const lastBackup = await fs.readFile(path.join(config.dataDir, '.last-backup'), 'utf8').catch(() => null);
  let seal = null;
  try {
    seal = await sealCertificateInfo();
  } catch (err) {
    seal = { error: err.message };
  }
  const settings = await getSettings();
  res.json({
    queue: { queued, running, failed },
    disk,
    lastBackup: lastBackup ? lastBackup.trim() : null,
    lastIntegrityCheck: settings.lastIntegrityCheck,
    openIntegrityAlerts: await Promise.all(
      (await IntegrityAlert.find({ resolvedAt: null }).sort({ detectedAt: -1 }).limit(20).lean()).map(async (a) => ({
        ...a,
        document: a.documentId ? await Document.findById(a.documentId, { code: 1, title: 1 }).lean() : null,
      })),
    ),
    seal,
    teamsConfigured: Boolean(config.powerAutomate.otpFlowUrl),
    notifyConfigured: Boolean(config.powerAutomate.notifyFlowUrl),
    smtpConfigured: Boolean(config.smtp.url),
    devOtpEcho: config.otpDevEcho,
    nodeEnv: config.nodeEnv,
  });
});

systemRouter.post('/integrity-alerts/:id/resolve', async (req, res) => {
  const body = parse(z.object({ note: z.string().trim().min(5).max(500) }), req.body);
  const a = await IntegrityAlert.findByIdAndUpdate(req.params.id, { $set: { resolvedAt: new Date() } }, { returnDocument: 'after' });
  if (!a) throw errors.notFound();
  await audit({ actor: actors.user(req.user), action: 'integrity.alert_resolved', target: { type: 'document', id: a.documentId }, details: { alertId: String(a._id), note: body.note }, ip: req.ip });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- settings
systemRouter.get('/settings', async (_req, res) => res.json(await getSettings()));
systemRouter.put('/settings', async (req, res) => {
  const body = parse(
    z.object({
      maxUploadMb: z.number().int().min(1).max(100).optional(),
      twoAdminDeletion: z.boolean().optional(),
      softDeleteDays: z.number().int().min(1).max(365).optional(),
    }),
    req.body,
  );
  await getSettings();
  const s = await Settings.findByIdAndUpdate('global', { $set: body }, { returnDocument: 'after' }).lean();
  await audit({ actor: actors.user(req.user), action: 'settings.updated', target: { type: 'settings', id: 'global' }, details: body, ip: req.ip });
  res.json(s);
});
