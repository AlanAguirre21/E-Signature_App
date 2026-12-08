// Worker: prepare step (spec §18.1). Original → (DOCX conversion) → normalize → anchors → hide tags → seal v1.
import fs from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { Document, DocumentVersion } from '../../db/models.js';
import { AppError } from '../../lib/errors.js';
import { sha256 } from '../../lib/crypto.js';
import { logger } from '../../lib/logger.js';
import { audit, actors } from '../../audit/audit.js';
import { config } from '../../config/index.js';
import { readFile, writeFileAtomic, newTmpDir, versionFileName } from '../../storage/files.js';
import { convertDocxToPdf } from '../../pdf/convert.js';
import { detectAnchors } from '../../pdf/anchors.js';
import { hideTags } from '../../pdf/stamp.js';
import { sealPdf } from '../../pdf/seal.js';
import { emitWebhook } from '../webhooks/service.js';
import { assertKnownRoles } from './roles.js';
import { createSlots } from './service.js';

async function fail(doc, err) {
  const failure = {
    code: err instanceof AppError ? err.code : 'PREPARE_FAILED',
    message: err instanceof AppError ? err.message : 'No se pudo procesar el documento.',
    details: err instanceof AppError ? err.details : undefined,
    at: new Date(),
  };
  if (!(err instanceof AppError)) logger.error({ err, documentId: String(doc._id) }, 'prepare failed');
  await Document.updateOne({ _id: doc._id }, { $set: { status: 'failed', failure, pendingSlotsRequest: null } });
  await audit({ actor: actors.system(), action: 'document.failed', target: { type: 'document', id: doc._id }, details: { code: failure.code } });
  await emitWebhook(doc, 'document.failed', { error: { code: failure.code, message: failure.message, details: failure.details || null } });
}

export async function prepareDocument(documentId) {
  const doc = await Document.findById(documentId);
  if (!doc || doc.status !== 'processing') return;
  const tmpDir = await newTmpDir(`prep_${documentId}`);
  try {
    const original = await readFile(doc.original.path);
    let pdfBytes = original;
    if (doc.original.mime !== 'application/pdf') {
      pdfBytes = await convertDocxToPdf(original, tmpDir);
    }

    let pdf;
    try {
      pdf = await PDFDocument.load(pdfBytes, { updateMetadata: false });
    } catch {
      throw new AppError(415, 'UNSUPPORTED_FILE', 'El PDF está dañado, cifrado o no se puede leer.');
    }
    const pageCount = pdf.getPageCount();
    if (pageCount > config.limits.maxPages) {
      throw new AppError(422, 'PAGE_LIMIT', `El documento tiene ${pageCount} páginas; el máximo es ${config.limits.maxPages}.`);
    }
    const normalized = Buffer.from(await pdf.save());

    const { anchors, duplicates } = await detectAnchors(normalized);
    if (duplicates.length) {
      throw new AppError(422, 'DUPLICATE_ANCHOR', `Etiquetas de firma repetidas: ${duplicates.map((d) => `${d.key} (págs. ${d.pages.join(', ')})`).join('; ')}.`, { duplicates });
    }
    await assertKnownRoles([...new Set(anchors.map((a) => a.roleKey))]);

    const working = anchors.length ? await hideTags(normalized, anchors) : normalized;
    const workingPath = `${doc.storageDir}/working.pdf`;
    const sealed = await sealPdf(working, { reason: `Preparación del documento ${doc.code}` });
    const v1Path = await writeFileAtomic(`${doc.storageDir}/${versionFileName(1)}`, sealed);
    await writeFileAtomic(workingPath, working, { mode: 0o640, overwrite: true });

    await DocumentVersion.create({
      documentId: doc._id,
      number: 1,
      path: v1Path,
      sha256: sha256(sealed),
      workingSha256: sha256(working),
      prevSha256: null,
      cause: 'prepare',
      sizeBytes: sealed.length,
    });
    doc.anchors = anchors.map(({ tagBox, ...a }) => a); // eslint-disable-line no-unused-vars
    doc.pageCount = pageCount;
    doc.currentVersion = 1;
    doc.workingPath = workingPath;
    doc.status = 'ready';
    doc.failure = null;
    const slotsRequest = doc.pendingSlotsRequest;
    doc.pendingSlotsRequest = null;
    await audit({
      actor: actors.system(),
      action: 'document.prepared',
      target: { type: 'document', id: doc._id },
      details: { version: 1, sha256: sha256(sealed), anchors: anchors.length, pageCount },
    });

    // Integration API: slots requested at creation ("auto" or explicit anchors). createSlots saves the
    // document directly as `pending`, so callers never observe an intermediate `ready` without slots.
    if (slotsRequest && (slotsRequest === 'auto' || slotsRequest.length)) {
      const keys = slotsRequest === 'auto' ? doc.anchors.map((a) => a.key) : slotsRequest;
      try {
        if (!keys.length) throw new AppError(422, 'NO_ANCHORS', 'No se encontraron etiquetas de firma en el documento.');
        await createSlots(doc, keys, { type: 'app', id: String(doc.source.appId) }, { actor: { type: 'app', id: String(doc.source.appId) }, initial: true });
      } catch (err) {
        doc.status = 'processing'; // keep v1 and anchors; fail() below marks the document failed
        await doc.save();
        throw err;
      }
    } else {
      await doc.save();
    }
    const fresh = await Document.findById(doc._id);
    await emitWebhook(fresh, 'document.ready', { anchors: fresh.anchors.map((a) => ({ key: a.key, page: a.page })) });
  } catch (err) {
    const current = await Document.findById(documentId);
    await fail(current || doc, err);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
