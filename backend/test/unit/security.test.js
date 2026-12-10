import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { pinRuleViolation } from '../../src/modules/auth/pin.js';
import { hashCode, maskUpn } from '../../src/modules/auth/otp.js';
import { encrypt, decrypt, randomBase62, newSignatureId, newOtpCode, canonicalJSON } from '../../src/lib/crypto.js';
import { hashEntry, GENESIS_HASH } from '../../src/audit/audit.js';
import { signWebhook } from '../../src/modules/webhooks/service.js';
import { otsu } from '../../src/modules/me/signatureImage.js';
import { zipEntryNames } from '../../src/pdf/validate.js';
import { slugify, downloadFilename } from '../../src/modules/documents/format.js';
import { formatStamp } from '../../src/lib/time.js';

describe('PIN rules (FR-AUTH-03)', () => {
  it.each([
    ['12345', 'not 6 digits'],
    ['abcdef', 'not digits'],
    ['777777', 'same digit'],
    ['123456', 'ascending'],
    ['987654', 'descending'],
  ])('rejects %s (%s)', (pin) => expect(pinRuleViolation(pin, 'Z100200')).not.toBeNull());

  it('rejects the digits of the Z', () => {
    expect(pinRuleViolation('100200', 'Z100200')).not.toBeNull();
  });

  it('accepts a reasonable PIN', () => {
    expect(pinRuleViolation('246810', 'Z100200')).toBeNull();
    expect(pinRuleViolation('583920', 'ZABC')).toBeNull();
  });
});

describe('OTP', () => {
  it('codes are 6 digits', () => {
    for (let i = 0; i < 200; i++) expect(newOtpCode()).toMatch(/^\d{6}$/);
  });
  it('hash depends on salt', () => {
    expect(hashCode('a', '123456')).not.toBe(hashCode('b', '123456'));
    expect(hashCode('a', '123456')).toMatch(/^[0-9a-f]{64}$/);
  });
  it('masks the UPN', () => {
    expect(maskUpn('ana.lopez@zf.com')).toBe('an*******@zf.com');
  });
});

describe('crypto helpers', () => {
  it('AES-256-GCM round trip and tamper detection', () => {
    const enc = encrypt('https://flow.example/secret');
    expect(enc.startsWith('v1.')).toBe(true);
    expect(decrypt(enc)).toBe('https://flow.example/secret');
    const parts = enc.split('.');
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });
  it('signature ids are 22-char base62', () => {
    const ids = new Set(Array.from({ length: 500 }, newSignatureId));
    expect(ids.size).toBe(500);
    for (const id of ids) expect(id).toMatch(/^[0-9A-Za-z]{22}$/);
    expect(randomBase62(40)).toHaveLength(40);
  });
  it('canonical JSON sorts keys recursively', () => {
    expect(canonicalJSON({ b: 1, a: { d: 2, c: [3, { f: 1, e: 2 }] } })).toBe('{"a":{"c":[3,{"e":2,"f":1}],"d":2},"b":1}');
  });
});

describe('audit hash chain', () => {
  const entry = { seq: 1, ts: new Date('2026-12-08T17:00:00Z'), actor: { type: 'system', id: 'system', z: null }, action: 'x', target: { type: null, id: null }, details: {}, ip: null, prevHash: GENESIS_HASH };
  it('is deterministic and sensitive to every field', () => {
    const h = hashEntry(entry);
    expect(hashEntry({ ...entry })).toBe(h);
    expect(hashEntry({ ...entry, details: { a: 1 } })).not.toBe(h);
    expect(hashEntry({ ...entry, prevHash: '1'.repeat(64) })).not.toBe(h);
    expect(hashEntry({ ...entry, ts: new Date('2026-12-08T17:00:01Z') })).not.toBe(h);
  });
});

describe('webhook signature (spec §20.3)', () => {
  it('matches the receiver-side recipe', () => {
    const body = '{"event":"signature.completed"}';
    const expected = 'sha256=' + crypto.createHmac('sha256', 'secret').update(`1765215732.${body}`).digest('hex');
    expect(signWebhook('secret', 1765215732, body)).toBe(expected);
  });
});

describe('misc', () => {
  it('otsu finds a threshold between two populations', () => {
    const gray = Buffer.from([...Array(500).fill(30), ...Array(1500).fill(220)]);
    const t = otsu(gray);
    expect(t).toBeGreaterThanOrEqual(30);
    expect(t).toBeLessThan(220);
  });
  it('reads ZIP entry names (macro detection)', () => {
    // Minimal ZIP with one stored, empty entry "word/vbaProject.bin".
    const name = Buffer.from('word/vbaProject.bin');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(name.length, 28);
    const cdOffset = 30 + name.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(46 + name.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);
    const zip = Buffer.concat([local, name, central, name, eocd]);
    expect(zipEntryNames(zip)).toEqual(['word/vbaProject.bin']);
  });
  it('download filename follows FR-DOC-09', () => {
    expect(slugify('Cambio de puesto — Juan Pérez')).toBe('cambio-de-puesto-juan-perez');
    expect(downloadFilename({ code: 'ESG-2026-000123', title: 'Cambio de puesto' }, 2)).toBe('ESG-2026-000123_cambio-de-puesto_v2.pdf');
  });
  it('stamp time is Mexico City local', () => {
    expect(formatStamp(new Date('2026-12-08T17:42:00Z'))).toBe('2026-12-08 11:42 CST');
  });
});

describe('OTTO question log (personal data)', async () => {
  const { maskPersonalData } = await import('../../src/modules/otto/routes.js');
  it('masks a PIN or any run of 4+ digits', () => {
    expect(maskPersonalData('mi pin es 246810 y no entra')).toBe('mi pin es [número] y no entra');
    expect(maskPersonalData('tel 33 1234 5678')).toBe('tel [número]');
  });
  it('masks e-mails', () => {
    expect(maskPersonalData('escribe a ana.lopez@zf.com')).toBe('escribe a [correo]');
  });
  it('keeps short numbers that are part of the question', () => {
    expect(maskPersonalData('firmar 20 documentos con el código de 6 dígitos')).toBe('firmar 20 documentos con el código de 6 dígitos');
  });
});
