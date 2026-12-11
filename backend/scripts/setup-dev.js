// Development setup: fills backend/.env with random secrets and creates a self-signed seal certificate.
// Never use the generated certificate in production: IT must issue the real one (spec §32 O5).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env');
const certDir = path.join(root, 'certs');
const p12Path = path.join(certDir, 'seal-dev.p12');

const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
const has = (k) => new RegExp(`^${k}=.+`, 'm').test(existing);
const passphrase = existing.match(/^SEAL_P12_PASSPHRASE=(.+)$/m)?.[1] || crypto.randomBytes(18).toString('base64url');

const defaults = {
  NODE_ENV: 'development',
  PORT: '3060',
  MONGO_URI: 'mongodb://127.0.0.1:27017/esign',
  SESSION_SECRET: crypto.randomBytes(32).toString('base64url'),
  DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
  DATA_DIR: './data',
  SEAL_P12_PATH: './certs/seal-dev.p12',
  SEAL_P12_PASSPHRASE: passphrase,
  PUBLIC_BASE_URL: 'http://localhost:5160',
  PA_OTP_FLOW_URL: '',
  PA_NOTIFY_FLOW_URL: '',
  PA_FLOW_SECRET: '',
  SMTP_URL: '',
  OTP_DEV_ECHO: 'true',
  SYSTEM_ADMIN_Z: 'Z0348562',
  SYSTEM_ADMIN_PIN: '210604',
  SYSTEM_ADMIN_NAME: 'Administrador Control',
  SYSTEM_ADMIN_EMAIL: 'administrador.control@esign.local',
};

const add = Object.entries(defaults).filter(([k]) => !has(k) && !new RegExp(`^${k}=`, 'm').test(existing));
const fillEmpty = Object.entries(defaults).filter(([k, v]) => v && new RegExp(`^${k}=\\s*$`, 'm').test(existing));
let out = existing;
for (const [k, v] of fillEmpty) out = out.replace(new RegExp(`^${k}=\\s*$`, 'm'), `${k}=${v}`);
if (add.length) out = `${out.trimEnd()}${out.trim() ? '\n' : ''}${add.map(([k, v]) => `${k}=${v}`).join('\n')}\n`;
fs.writeFileSync(envPath, out);
console.log(`.env: ${add.length} added, ${fillEmpty.length} filled`);

if (fs.existsSync(p12Path)) {
  console.log('Seal certificate already exists:', p12Path);
} else {
  fs.mkdirSync(certDir, { recursive: true });
  console.log('Generating self-signed seal certificate (RSA 2048)…');
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = `01${crypto.randomBytes(8).toString('hex')}`;
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 3 * 365 * 86400_000);
  const attrs = [
    { name: 'commonName', value: 'ZF El Salto E-Signature Service (DEV)' },
    { name: 'organizationName', value: 'ZF El Salto (development)' },
    { name: 'countryName', value: 'MX' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], passphrase, { algorithm: '3des' });
  fs.writeFileSync(p12Path, Buffer.from(forge.asn1.toDer(asn).getBytes(), 'binary'), { mode: 0o400 });
  console.log('Wrote', p12Path);
}
