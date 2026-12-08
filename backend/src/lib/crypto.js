import crypto from 'node:crypto';
import { config } from '../config/index.js';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
export const hmacSha256 = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

/** Uniform random base62 string of `length` chars (rejection sampling, no modulo bias). */
export function randomBase62(length) {
  let out = '';
  while (out.length < length) {
    for (const b of crypto.randomBytes(length * 2)) {
      if (b < 248) out += BASE62[b % 62]; // 248 = 4 * 62
      if (out.length === length) break;
    }
  }
  return out;
}

/** Public signature id: 22 base62 chars ≈ 131 bits (spec §8.10, ≥128 bits). */
export const newSignatureId = () => randomBase62(22);

export function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** 6-digit OTP from a CSPRNG, zero padded (spec §11.2). */
export const newOtpCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

// AES-256-GCM for fields encrypted at rest (spec §24.6). Format: v1.<iv>.<tag>.<ciphertext> (base64url).
function key() {
  const k = Buffer.from(config.dataEncryptionKey, 'base64');
  if (k.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
  return k;
}

export function encrypt(plain) {
  if (plain === null || plain === undefined || plain === '') return plain;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}

export function decrypt(value) {
  if (!value) return value;
  const [v, iv, tag, data] = String(value).split('.');
  if (v !== 'v1') throw new Error('Unknown encrypted value format');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}

/** Stable JSON: object keys sorted recursively; Dates as ISO strings. Used by the audit hash chain. */
export function canonicalJSON(value) {
  const norm = (v) => {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'object' && typeof v.toHexString === 'function') return v.toHexString();
    if (Array.isArray(v)) return v.map(norm);
    if (typeof v === 'object') {
      return Object.keys(v)
        .sort()
        .reduce((o, k) => {
          if (v[k] !== undefined) o[k] = norm(v[k]);
          return o;
        }, {});
    }
    return v;
  };
  return JSON.stringify(norm(value));
}
