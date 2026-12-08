// Signature image processing (spec §13).
import sharp from 'sharp';
import { AppError } from '../../lib/errors.js';

const MAX_W = 600;
const MAX_H = 240;
const PAD = 8;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const JPG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

export function sniffImage(buf) {
  if (buf.subarray(0, 4).equals(PNG_MAGIC)) return 'png';
  if (buf.subarray(0, 3).equals(JPG_MAGIC)) return 'jpeg';
  if (buf.subarray(4, 12).toString('latin1').match(/^ftyp(heic|heix|mif1|msf1|hevc)/)) return 'heic';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/** Otsu's threshold on a 256-bin histogram. */
export function otsu(gray) {
  const hist = new Array(256).fill(0);
  for (const v of gray) hist[v] += 1;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 160;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** From a 4-channel RGBA raw buffer: crop to ink bounding box, pad, fit 600×240, encode PNG. */
async function finish(rgba, width, height) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let ink = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] > 16) {
        ink += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (ink < 50) throw new AppError(422, 'SIGNATURE_EMPTY', 'No se detectó una firma en la imagen. Intenta de nuevo con mejor luz y fondo blanco.');
  if (ink / (width * height) > 0.45) {
    throw new AppError(422, 'SIGNATURE_UNCLEAR', 'La imagen tiene demasiado contenido oscuro. Usa una hoja blanca y buena iluminación.');
  }
  const png = await sharp(rgba, { raw: { width, height, channels: 4 } })
    .extract({ left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
    .extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .resize({ width: MAX_W, height: MAX_H, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer({ resolveWithObject: true });
  return { buffer: png.data, widthPx: png.info.width, heightPx: png.info.height };
}

/** Uploaded photo → black ink on transparent background (spec §13.2). */
export async function cleanUploadedPhoto(buf) {
  const kind = sniffImage(buf);
  if (!kind) throw new AppError(415, 'UNSUPPORTED_FILE', 'El archivo no es una imagen JPG o PNG.');
  let raw;
  try {
    raw = await sharp(buf, { failOn: 'error' })
      .rotate() // EXIF auto-rotate; output carries no metadata
      .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
      .grayscale()
      .normalize()
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new AppError(
      415,
      'UNSUPPORTED_FILE',
      kind === 'heic' ? 'Las fotos HEIC no son compatibles en el servidor. Toma la foto en JPG o sube una captura.' : 'No se pudo leer la imagen.',
    );
  }
  const { data, info } = raw;
  const gray = info.channels === 1 ? data : data.filter((_, i) => i % info.channels === 0);
  // Otsu, but never above 200: paper shadows should not become ink.
  const t = Math.min(otsu(gray), 200);
  const rgba = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0; i < info.width * info.height; i++) {
    rgba[i * 4 + 3] = gray[i] < t ? 255 : 0; // RGB stay 0 = black ink
  }
  return finish(rgba, info.width, info.height);
}

/** Drawn PNG from signature_pad (transparent background) → normalized black-ink PNG. */
export async function cleanDrawnPng(buf) {
  if (sniffImage(buf) !== 'png') throw new AppError(415, 'UNSUPPORTED_FILE', 'La firma dibujada debe ser PNG.');
  const { data, info } = await sharp(buf, { failOn: 'error' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const rgba = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0; i < info.width * info.height; i++) rgba[i * 4 + 3] = data[i * 4 + 3];
  return finish(rgba, info.width, info.height);
}
