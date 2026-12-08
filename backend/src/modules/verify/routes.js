// Public verification page (spec §17). No login; metadata only; rate-limited.
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, DocumentType, DocumentVersion, IntegrityAlert, Signature } from '../../db/models.js';
import { config } from '../../config/index.js';
import { formatUi, formatDate } from '../../lib/time.js';
import { renderVerifyPage } from './page.js';

export const verifyRouter = Router();

const here = path.dirname(fileURLToPath(import.meta.url));
const logoDataUri = `data:image/svg+xml;base64,${fs.readFileSync(path.join(here, 'assets', 'zf-logo.svg')).toString('base64')}`;

verifyRouter.use(
  rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).type('text/plain').send('Demasiadas solicitudes. Intenta en un minuto.'),
  }),
);

const SIG_ID = /^[0-9A-Za-z]{22}$/;
const constantDelay = () => new Promise((r) => setTimeout(r, 250 + Math.floor(Math.random() * 100)));

/** Build the verification data for a signature id, or null. */
export async function verificationData(signatureId) {
  if (!SIG_ID.test(signatureId)) return null;
  const sig = await Signature.findById(signatureId).lean();
  if (!sig) return null;
  const doc = await Document.findById(sig.documentId).lean();
  if (!doc) return null;
  const [type, versions, all, alerts] = await Promise.all([
    DocumentType.findOne({ code: doc.typeCode }, { name: 1 }).lean(),
    DocumentVersion.find({ documentId: doc._id }, { number: 1, sha256: 1, createdAt: 1 }).sort({ number: 1 }).lean(),
    Signature.find({ documentId: doc._id }).sort({ signedAt: 1 }).lean(),
    IntegrityAlert.find({ documentId: doc._id, resolvedAt: null }).lean(),
  ]);
  const thisVersion = versions.find((v) => v.number === sig.versionAfter);

  let state = 'valid';
  if (alerts.length) state = 'integrity_alert';
  else if (doc.status === 'purged') state = 'deleted';
  else if (doc.status === 'scheduled_purge') state = 'scheduled_deletion';
  else if (doc.status === 'cancelled') state = 'cancelled';
  else if (doc.currentVersion > sig.versionAfter) state = 'valid_newer';

  return {
    state,
    signature: {
      id: sig._id,
      shortCode: sig.shortCode,
      signer: {
        fullName: sig.snapshot.fullName,
        z: sig.snapshot.z,
        position: sig.snapshot.positionTitle,
        area: sig.snapshot.areaName,
        roleLabel: sig.snapshot.roleLabel,
      },
      signedAt: sig.signedAt,
      signedAtLocal: formatUi(sig.signedAt),
    },
    document: {
      code: doc.code,
      title: doc.title,
      type: type?.name || doc.typeCode,
      status: doc.status,
      version: sig.versionAfter,
      versionSha256: thisVersion?.sha256 || sig.hashAfter,
      currentVersion: doc.currentVersion,
      deletedAt: doc.deletion?.deletedAt || null,
      deletedAtLocal: doc.deletion?.deletedAt ? formatDate(doc.deletion.deletedAt) : null,
    },
    signatures: all.map((s) => ({
      id: s._id,
      fullName: s.snapshot.fullName,
      position: s.snapshot.positionTitle,
      signedAtLocal: formatUi(s.signedAt),
      version: s.versionAfter,
      isThis: s._id === sig._id,
    })),
    versionHashes: versions.map((v) => ({ number: v.number, sha256: v.sha256 })),
    portalUrl: `${config.publicBaseUrl}/d/${doc.code}`,
  };
}

// Manual lookup by short code (FR-VER-05): /v/lookup?c=7fK2pQ9a
verifyRouter.get('/lookup', async (req, res) => {
  const c = String(req.query.c || '').trim();
  if (!/^[0-9A-Za-z]{8}$/.test(c)) {
    await constantDelay();
    return res.status(404).send(renderVerifyPage({ data: null, nonce: res.locals.cspNonce, logo: logoDataUri, lookup: c }));
  }
  const matches = await Signature.find({ shortCode: c }, { _id: 1 }).limit(2).lean();
  if (matches.length !== 1) {
    await constantDelay();
    return res.status(404).send(renderVerifyPage({ data: null, nonce: res.locals.cspNonce, logo: logoDataUri, lookup: c }));
  }
  res.redirect(302, `/v/${matches[0]._id}`);
});

verifyRouter.get('/:id.json', async (req, res) => {
  const data = await verificationData(req.params.id);
  if (!data) {
    await constantDelay();
    return res.status(404).json({ state: 'not_found' });
  }
  res.set('Cache-Control', 'no-store').json(data);
});

verifyRouter.get('/:id', async (req, res) => {
  const data = await verificationData(req.params.id);
  if (!data) await constantDelay();
  res
    .status(data ? 200 : 404)
    .set('Cache-Control', 'no-store')
    .type('html')
    .send(renderVerifyPage({ data, nonce: res.locals.cspNonce, logo: logoDataUri }));
});

verifyRouter.get('/', async (_req, res) => {
  res.type('html').send(renderVerifyPage({ data: null, nonce: res.locals.cspNonce, logo: logoDataUri, lookup: '' }));
});
