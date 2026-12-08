// Upload validation (spec §18.2): magic bytes, macros, encryption, page count.
import { PDFDocument } from 'pdf-lib';
import { AppError } from '../lib/errors.js';

/** Minimal ZIP central-directory reader: returns the entry names. No decompression needed. */
export function zipEntryNames(buf) {
  // End of central directory record: signature 0x06054b50, search backwards (comment ≤ 64 KiB).
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const names = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt ZIP');
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    names.push(buf.subarray(p + 46, p + 46 + nameLen).toString('utf8'));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

/**
 * Identify and validate an uploaded file.
 * @returns {{kind: 'pdf'|'docx', mime: string, pageCount?: number, hasDigitalSignatures?: boolean}}
 */
export async function validateUpload(buf, { maxPages = 100 } = {}) {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    let pdf;
    try {
      pdf = await PDFDocument.load(buf, { updateMetadata: false });
    } catch (err) {
      if (/encrypt/i.test(err?.message || '') || err?.constructor?.name === 'EncryptedPDFError') {
        throw new AppError(415, 'UNSUPPORTED_FILE', 'El PDF está protegido con contraseña o cifrado. Sube una versión sin protección.', { reason: 'encrypted' });
      }
      throw new AppError(415, 'UNSUPPORTED_FILE', 'El PDF está dañado o no se puede leer.', { reason: 'corrupt' });
    }
    if (pdf.isEncrypted) {
      throw new AppError(415, 'UNSUPPORTED_FILE', 'El PDF está protegido con contraseña o cifrado. Sube una versión sin protección.', { reason: 'encrypted' });
    }
    const pageCount = pdf.getPageCount();
    if (pageCount < 1) throw new AppError(415, 'UNSUPPORTED_FILE', 'El PDF no tiene páginas.');
    if (pageCount > maxPages) throw new AppError(422, 'PAGE_LIMIT', `El documento tiene ${pageCount} páginas; el máximo es ${maxPages}.`);
    const hasDigitalSignatures = buf.includes(Buffer.from('/ByteRange', 'latin1'));
    return { kind: 'pdf', mime: 'application/pdf', pageCount, hasDigitalSignatures };
  }

  if (buf.readUInt32LE(0) === 0x04034b50) {
    let names;
    try {
      names = zipEntryNames(buf);
    } catch {
      throw new AppError(415, 'UNSUPPORTED_FILE', 'El archivo DOCX está dañado.');
    }
    if (!names.includes('word/document.xml')) throw new AppError(415, 'UNSUPPORTED_FILE', 'Solo se aceptan archivos PDF o DOCX.');
    if (names.some((n) => /vbaProject\.bin$/i.test(n) || /vbaData\.xml$/i.test(n))) {
      throw new AppError(415, 'UNSUPPORTED_FILE', 'El documento contiene macros. Guarda el archivo como .docx sin macros.', { reason: 'macros' });
    }
    return { kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  }
  throw new AppError(415, 'UNSUPPORTED_FILE', 'Solo se aceptan archivos PDF o DOCX.');
}
