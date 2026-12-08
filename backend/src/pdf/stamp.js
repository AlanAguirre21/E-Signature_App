// Visible signature stamp (spec §15) and QR (spec §16), drawn with pdf-lib as vectors.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';

const BLACK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);
const BORDER = rgb(37 / 255, 99 / 255, 235 / 255); // design-system accent #2563eb
const QUIET_MODULES = 2;

/** Replace characters Helvetica/WinAnsi cannot encode (keeps á é í ó ú ü ñ). */
export function winAnsiSafe(font, text) {
  let out = '';
  for (const ch of String(text)) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      try {
        font.encodeText(base);
        out += base;
      } catch {
        out += '?';
      }
    }
  }
  return out;
}

export function truncateToWidth(font, text, size, maxWidth) {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > maxWidth) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Draw a QR code (error correction M, quiet zone 2 modules) as vector rectangles. */
export function drawQr(page, text, x, y, size) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const total = n + QUIET_MODULES * 2;
  const m = size / total;
  page.drawRectangle({ x, y, width: size, height: size, color: WHITE });
  for (let row = 0; row < n; row++) {
    let col = 0;
    while (col < n) {
      if (!qr.modules.get(row, col)) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < n && qr.modules.get(row, col)) col += 1;
      // Row 0 is the top of the symbol; PDF y grows upwards. Slight overlap avoids hairline gaps.
      page.drawRectangle({
        x: x + (QUIET_MODULES + start) * m,
        y: y + size - (QUIET_MODULES + row + 1) * m,
        width: (col - start) * m + 0.01,
        height: m + 0.01,
        color: BLACK,
      });
    }
  }
}

/** QR side for a box (spec §15): ≥54 pt when h ≥ 60, else h − 6 with a 40 pt minimum. */
export const qrSizeFor = (w, h) => (h >= 60 ? Math.min(h - 6, 90, w * 0.4) : Math.max(40, h - 6));

/**
 * Stamp one signature onto `pdfBytes` (the unsealed working copy). Returns the new bytes.
 * @param {object} p
 * @param {{page, x, y, w, h}} p.anchor   PDF points, origin bottom-left, page 1-based
 * @param {string} p.qrUrl
 * @param {Buffer} p.signaturePng          transparent PNG
 * @param {string} p.line1                 "{fullName} · {positionTitle}"
 * @param {string} p.line2                 "{YYYY-MM-DD HH:mm} {tz} · ID {shortCode}"
 * @param {boolean} [p.border=true]
 */
export async function stampSignature(pdfBytes, { anchor, qrUrl, signaturePng, line1, line2, border = true }) {
  const pdf = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const page = pdf.getPage(anchor.page - 1);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const { x, y, w, h } = anchor;

  if (border) page.drawRectangle({ x, y, width: w, height: h, borderColor: BORDER, borderWidth: 0.5 });

  const q = qrSizeFor(w, h);
  drawQr(page, qrUrl, x + 3, y + (h - q) / 2, q);

  const left = x + q + 8;
  const right = x + w - 3;
  const textWidth = right - left;

  // Signature image fits inside the area above the two text lines, aspect kept, centred.
  const img = await pdf.embedPng(signaturePng);
  const areaBottom = y + 22;
  const areaTop = y + h - 4;
  const areaH = Math.max(8, areaTop - areaBottom);
  const scale = Math.min(textWidth / img.width, areaH / img.height);
  const iw = img.width * scale;
  const ih = img.height * scale;
  page.drawImage(img, { x: left + (textWidth - iw) / 2, y: areaBottom + (areaH - ih) / 2, width: iw, height: ih });

  const l1 = truncateToWidth(font, winAnsiSafe(font, line1), 6, textWidth);
  const l2 = truncateToWidth(font, winAnsiSafe(font, line2), 5.5, textWidth);
  page.drawText(l1, { x: left, y: y + 13, size: 6, font, color: BLACK });
  page.drawText(l2, { x: left, y: y + 5, size: 5.5, font, color: BLACK });

  return Buffer.from(await pdf.save({ updateFieldAppearances: false }));
}

/** White rectangles over tag text so tags never show (spec §14.4). */
export async function hideTags(pdfBytes, anchors) {
  const pdf = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  for (const a of anchors) {
    if (!a.tagBox) continue;
    const page = pdf.getPage(a.page - 1);
    // Horizontal pad absorbs the per-glyph position estimate (see anchors.js).
    const padX = Math.max(1.5, a.tagBox.h * 0.15);
    page.drawRectangle({ x: a.tagBox.x - padX, y: a.tagBox.y - 1, width: a.tagBox.w + 2 * padX, height: a.tagBox.h + 2, color: WHITE });
  }
  return Buffer.from(await pdf.save());
}
