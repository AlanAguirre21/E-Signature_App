// Profile and saved signature image (spec §10.2, §13, §21).
import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { User, SignatureImage, SignatureRole } from '../../db/models.js';
import { parse, errors } from '../../lib/errors.js';
import { sha256, randomToken } from '../../lib/crypto.js';
import { audit, actors } from '../../audit/audit.js';
import { dirs, writeFileAtomic, readFile, fileExists } from '../../storage/files.js';
import { requireUser, requireCsrf } from '../auth/session.js';
import { cleanUploadedPhoto, cleanDrawnPng } from './signatureImage.js';
import { config } from '../../config/index.js';

export const meRouter = Router();
meRouter.use(requireUser, requireCsrf);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.limits.signatureUploadMb * 1024 * 1024, files: 1 } });

export async function rolesHeldBy(userId) {
  const now = new Date();
  const roles = await SignatureRole.find({
    active: true,
    $or: [{ holderUserId: userId }, { delegateUserId: userId, delegateFrom: { $lte: now }, delegateUntil: { $gte: now } }],
  }).lean();
  return roles.map((r) => ({
    key: r.key,
    label: r.label,
    asDelegate: String(r.holderUserId) !== String(userId),
    delegateUntil: String(r.holderUserId) !== String(userId) ? r.delegateUntil : undefined,
  }));
}

meRouter.get('/', async (req, res) => {
  const u = await User.findById(req.user._id).populate('positionId', 'title code').populate('areaId', 'name code').populate('managerUserId', 'z fullName').lean();
  res.json({
    id: u._id,
    z: u.z,
    fullName: u.fullName,
    email: u.email,
    teamsUpn: u.teamsUpn,
    position: u.positionId ? { code: u.positionId.code, title: u.positionId.title } : null,
    area: u.areaId ? { code: u.areaId.code, name: u.areaId.name } : null,
    manager: u.managerUserId ? { z: u.managerUserId.z, fullName: u.managerUserId.fullName } : null,
    isAdmin: u.globalRole === 'admin',
    systemAccount: Boolean(u.systemAccount),
    hasSignature: Boolean(u.signatureImage),
    signatureUpdatedAt: u.signatureImage?.updatedAt || null,
    pinChangedAt: u.pinChangedAt,
    rolesHeld: await rolesHeldBy(u._id),
    csrfToken: req.session.csrfToken,
  });
});

meRouter.get('/signature', async (req, res) => {
  const img = req.user.signatureImage;
  if (!img || !fileExists(img.path)) throw errors.notFound('No tienes firma guardada.');
  res.set('Cache-Control', 'private, no-store').type('png').send(await readFile(img.path));
});

async function saveSignature(req, { buffer, widthPx, heightPx }, source) {
  const user = req.user;
  const hash = sha256(buffer);
  const relPath = `signatures/${user._id}/${hash}.png`;
  if (!fileExists(relPath)) await writeFileAtomic(relPath, buffer);
  await SignatureImage.create({ userId: user._id, path: relPath, sha256: hash, source });
  await User.updateOne(
    { _id: user._id },
    { $set: { signatureImage: { path: relPath, sha256: hash, widthPx, heightPx, source, updatedAt: new Date() } } },
  );
  await audit({ actor: actors.user(user), action: 'signature_image.saved', target: { type: 'user', id: user._id }, details: { source, sha256: hash }, ip: req.ip });
  return { sha256: hash, widthPx, heightPx, source };
}

// Drawn signature: { pngBase64 }
meRouter.put('/signature', async (req, res) => {
  const body = parse(z.object({ pngBase64: z.string().min(100).max(4_000_000) }), req.body);
  const buf = Buffer.from(body.pngBase64.replace(/^data:image\/png;base64,/, ''), 'base64');
  res.json(await saveSignature(req, await cleanDrawnPng(buf), 'drawn'));
});

// Photo upload → cleaned preview that the user must accept (FR-PROF-03).
const previewPath = (userId, previewId) => path.join(dirs.tmp, 'sigpreview', `${userId}_${previewId}.png`);

meRouter.post('/signature/upload', upload.single('file'), async (req, res) => {
  if (!req.file) throw errors.validation([{ path: 'file', message: 'Falta la imagen' }]);
  const cleaned = await cleanUploadedPhoto(req.file.buffer);
  const previewId = randomToken(12);
  await fs.mkdir(path.join(dirs.tmp, 'sigpreview'), { recursive: true });
  await fs.writeFile(previewPath(req.user._id, previewId), cleaned.buffer);
  res.json({ previewId, pngBase64: cleaned.buffer.toString('base64'), widthPx: cleaned.widthPx, heightPx: cleaned.heightPx });
});

meRouter.post('/signature/upload/:previewId/accept', async (req, res) => {
  const previewId = String(req.params.previewId);
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(previewId)) throw errors.notFound();
  const p = previewPath(req.user._id, previewId);
  const buffer = await fs.readFile(p).catch(() => null);
  if (!buffer) throw errors.notFound('La vista previa venció. Sube la foto de nuevo.');
  const meta = await sharp(buffer).metadata();
  const saved = await saveSignature(req, { buffer, widthPx: meta.width, heightPx: meta.height }, 'uploaded');
  await fs.rm(p, { force: true });
  res.json(saved);
});
