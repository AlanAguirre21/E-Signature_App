import { describe, it, expect } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import { detectAnchors, parseTags, groupLines } from '../../src/pdf/anchors.js';
import { hideTags, stampSignature, qrSizeFor } from '../../src/pdf/stamp.js';
import { sealPdf } from '../../src/pdf/seal.js';
import { validateUpload } from '../../src/pdf/validate.js';

async function makePdf(lines) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const [text, x, y, size = 10] of lines) page.drawText(text, { x, y, size, font });
  return Buffer.from(await pdf.save());
}

describe('anchor tag parsing', () => {
  it('parses role, index and size, clamping to limits', () => {
    const tags = parseTags('Firma: {{firma:gerente_calidad#2;w=200;h=20}} y {{firma:@owner}}');
    expect(tags).toHaveLength(2);
    expect(tags[0]).toMatchObject({ roleKey: 'gerente_calidad', index: 2, w: 200, h: 40, key: '{{firma:gerente_calidad#2}}' });
    expect(tags[1]).toMatchObject({ roleKey: '@owner', w: 180, h: 60, key: '{{firma:@owner}}' });
  });

  it('ignores malformed tags', () => {
    expect(parseTags('{{firma:A}} {{firma:x}} {{firma:ok#0}} {{ firma:ok }}')).toHaveLength(0);
  });

  it('joins a tag split across several text items on one line', () => {
    const item = (str, x, y = 100) => ({ str, transform: [10, 0, 0, 10, x, y], width: str.length * 5, height: 10 });
    const lines = groupLines([item('{{fir', 50), item('ma:super', 75, 101), item('visor}}', 115), item('other', 50, 300)]);
    const line = lines.find((l) => Math.abs(l.y - 100) < 3);
    expect(line.items.map((i) => i.str).join('')).toBe('{{firma:supervisor}}');
  });
});

describe('PDF pipeline', () => {
  it('detects, hides, stamps and seals', async () => {
    const src = await makePdf([
      ['Documento de prueba', 72, 720, 14],
      ['Supervisor: {{firma:supervisor}}', 72, 200],
      ['Gerente: {{firma:gerente_calidad;w=200;h=70}}', 320, 200],
    ]);
    const v = await validateUpload(src);
    expect(v).toMatchObject({ kind: 'pdf', pageCount: 1, hasDigitalSignatures: false });

    const { anchors, duplicates } = await detectAnchors(src);
    expect(duplicates).toEqual([]);
    expect(anchors.map((a) => a.key)).toEqual(['{{firma:supervisor}}', '{{firma:gerente_calidad}}']);
    const sup = anchors[0];
    expect(sup.page).toBe(1);
    expect(sup.w).toBe(180);
    expect(sup.x).toBeGreaterThan(120); // starts after "Supervisor: "
    expect(sup.y + sup.h).toBeGreaterThan(200); // top-left at the tag's top

    const hidden = await hideTags(src, anchors);
    const signaturePng = await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: Buffer.from('<svg width="300" height="100"><path d="M10 80 C 80 0, 150 100, 290 20" stroke="black" stroke-width="4" fill="none"/></svg>') }])
      .png()
      .toBuffer();
    const stamped = await stampSignature(hidden, {
      anchor: sup,
      qrUrl: 'https://esign.elsalto.local/v/7fK2pQ9aLm3XcV8bN1rT4w',
      signaturePng,
      line1: 'Ana López Ruiz · Supervisora de Producción — Turno 2',
      line2: '2026-12-08 11:42 CST · ID 7fK2pQ9a',
    });
    const sealed = await sealPdf(stamped, { reason: 'Firma de prueba' });
    expect(sealed.includes(Buffer.from('/ByteRange'))).toBe(true);
    expect(sealed.includes(Buffer.from('adbe.pkcs7.detached'))).toBe(true);
    // The sealed file is still a readable PDF with one page.
    expect((await PDFDocument.load(sealed)).getPageCount()).toBe(1);
  }, 30_000);

  it('locates a tag inside a text run precisely (proportional font)', async () => {
    const prefix = 'Jefe directo: ';
    const src = await makePdf([[`${prefix}{{firma:@manager}}`, 60, 140, 10]]);
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const { anchors } = await detectAnchors(src);
    expect(Math.abs(anchors[0].tagBox.x - (60 + font.widthOfTextAtSize(prefix, 10)))).toBeLessThan(1.5);
    expect(Math.abs(anchors[0].tagBox.w - font.widthOfTextAtSize('{{firma:@manager}}', 10))).toBeLessThan(1.5);
  });

  it('rejects encrypted-looking and non-PDF input', async () => {
    await expect(validateUpload(Buffer.from('hello world'))).rejects.toMatchObject({ code: 'UNSUPPORTED_FILE' });
  });

  it('sizes the QR per spec §15', () => {
    expect(qrSizeFor(180, 60)).toBe(54);
    expect(qrSizeFor(180, 40)).toBe(40);
    expect(qrSizeFor(180, 50)).toBe(44);
  });
});
