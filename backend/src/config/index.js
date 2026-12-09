// Central configuration. Every value comes from the environment (.env), see .env.example.
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const env = process.env;
const bool = (v, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));
const int = (v, d) => (v === undefined || v === '' ? d : Number.parseInt(v, 10));

const nodeEnv = env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

function required(name) {
  const v = env[name];
  if (!v) throw new Error(`Missing required environment variable ${name} (run "npm run setup:dev" in development)`);
  return v;
}

// Protected "Administrador Control" account (see src/modules/auth/systemAdmin.js).
function systemAdmin() {
  const z = required('SYSTEM_ADMIN_Z').trim().toUpperCase();
  const pin = required('SYSTEM_ADMIN_PIN').trim();
  const email = required('SYSTEM_ADMIN_EMAIL').trim().toLowerCase();
  if (!/^Z[0-9A-Z]{3,12}$/.test(z)) throw new Error('SYSTEM_ADMIN_Z must look like Z1234567');
  if (!/^\d{6}$/.test(pin)) throw new Error('SYSTEM_ADMIN_PIN must be exactly 6 digits');
  return {
    z,
    pin,
    email,
    teamsUpn: (env.SYSTEM_ADMIN_TEAMS_UPN || email).trim().toLowerCase(),
    fullName: (env.SYSTEM_ADMIN_NAME || 'Administrador Control').trim(),
  };
}

export const config = {
  nodeEnv,
  isProd,
  backendRoot,
  port: int(env.PORT, 3000),
  mongoUri: env.MONGO_URI || 'mongodb://127.0.0.1:27017/esign',
  sessionSecret: required('SESSION_SECRET'),
  dataEncryptionKey: required('DATA_ENCRYPTION_KEY'),
  systemAdmin: systemAdmin(),
  dataDir: path.resolve(backendRoot, env.DATA_DIR || './data'),
  frontendDist: path.resolve(backendRoot, env.FRONTEND_DIST || '../frontend/dist'),
  publicBaseUrl: (env.PUBLIC_BASE_URL || 'http://localhost:5173').replace(/\/$/, ''),
  cookieSecure: bool(env.COOKIE_SECURE, isProd),
  trustProxy: env.TRUST_PROXY || false,
  tls: { certPath: env.TLS_CERT_PATH || '', keyPath: env.TLS_KEY_PATH || '' },
  seal: {
    p12Path: env.SEAL_P12_PATH ? path.resolve(backendRoot, env.SEAL_P12_PATH) : '',
    passphrase: env.SEAL_P12_PASSPHRASE || '',
    name: env.SEAL_NAME || 'ZF El Salto E-Signature Service',
    location: env.SEAL_LOCATION || 'ZF El Salto, Jalisco, MX',
  },
  powerAutomate: {
    otpFlowUrl: env.PA_OTP_FLOW_URL || '',
    notifyFlowUrl: env.PA_NOTIFY_FLOW_URL || '',
    flowSecret: env.PA_FLOW_SECRET || '',
    timeoutMs: 10_000,
  },
  smtp: { url: env.SMTP_URL || '', from: env.SMTP_FROM || 'esign-noreply@localhost' },
  // Development only: print OTPs and notifications to the console when no flow is configured.
  otpDevEcho: !isProd && bool(env.OTP_DEV_ECHO, true),
  sofficePath: env.SOFFICE_PATH || (process.platform === 'win32' ? 'C:\\Program Files\\LibreOffice\\program\\soffice.exe' : 'soffice'),
  timeZone: 'America/Mexico_City',
  limits: {
    maxUploadMbDefault: 25,
    maxPages: 100,
    maxBatch: 20,
    signatureUploadMb: 10,
  },
  worker: { concurrency: int(env.WORKER_CONCURRENCY, 4) },
  logLevel: env.LOG_LEVEL || (isProd ? 'info' : 'debug'),
};
