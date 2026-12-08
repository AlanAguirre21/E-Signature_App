// Cookie sessions stored in MongoDB (spec §21, FR-AUTH-05/08).
import { Session, TrustedDevice, User } from '../../db/models.js';
import { config } from '../../config/index.js';
import { randomToken, sha256, timingSafeEqualStr } from '../../lib/crypto.js';
import { errors } from '../../lib/errors.js';
import { addHours, addMinutes } from '../../lib/time.js';

export const SESSION_COOKIE = 'esign_sid';
export const DEVICE_COOKIE = 'esign_td';
const SESSION_HOURS = 8;
const SHARED_IDLE_MIN = 30;
const TRUST_HOURS = 12;

const cookieOpts = (maxAgeMs) => ({
  httpOnly: true,
  secure: config.cookieSecure,
  sameSite: 'strict',
  path: '/',
  ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
});

export async function createSession(res, req, user, { sharedDevice = false } = {}) {
  const token = randomToken(32);
  const session = await Session.create({
    tokenHash: sha256(token),
    userId: user._id,
    csrfToken: randomToken(24),
    idleMinutes: sharedDevice ? SHARED_IDLE_MIN : null,
    expiresAt: addHours(new Date(), SESSION_HOURS),
    ip: req.ip,
    userAgent: String(req.get('user-agent') || '').slice(0, 300),
  });
  res.cookie(SESSION_COOKIE, token, cookieOpts(SESSION_HOURS * 3600_000));
  return session;
}

export async function destroySession(req, res) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) await Session.deleteOne({ tokenHash: sha256(token) });
  res.clearCookie(SESSION_COOKIE, cookieOpts());
}

export async function trustDevice(res, user) {
  const token = randomToken(32);
  await TrustedDevice.create({ tokenHash: sha256(token), userId: user._id, expiresAt: addHours(new Date(), TRUST_HOURS) });
  res.cookie(DEVICE_COOKIE, token, cookieOpts(TRUST_HOURS * 3600_000));
}

export async function isTrustedDevice(req, user) {
  const token = req.cookies?.[DEVICE_COOKIE];
  if (!token) return false;
  const td = await TrustedDevice.findOne({ tokenHash: sha256(token), userId: user._id, expiresAt: { $gt: new Date() } }).lean();
  return Boolean(td);
}

/** Loads req.user / req.session when a valid session cookie is present. */
export async function loadSession(req, _res, next) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return next();
  const s = await Session.findOne({ tokenHash: sha256(token) });
  const now = new Date();
  if (!s || s.expiresAt < now) return next();
  if (s.idleMinutes && addMinutes(s.lastSeenAt, s.idleMinutes) < now) {
    await Session.deleteOne({ _id: s._id });
    return next();
  }
  const user = await User.findById(s.userId);
  if (!user || !user.active) return next();
  if (now - s.lastSeenAt > 60_000) await Session.updateOne({ _id: s._id }, { $set: { lastSeenAt: now } });
  req.session = s;
  req.user = user;
  next();
}

export function requireUser(req, _res, next) {
  if (!req.user) throw errors.unauthorized('Inicia sesión para continuar.');
  next();
}

export function requireAdmin(req, _res, next) {
  if (!req.user) throw errors.unauthorized('Inicia sesión para continuar.');
  if (req.user.globalRole !== 'admin') throw errors.notFound();
  next();
}

/** CSRF: non-GET calls from a session must echo the session's token in X-CSRF-Token. */
export function requireCsrf(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.session) return next();
  const header = req.get('x-csrf-token');
  if (!header || !timingSafeEqualStr(header, req.session.csrfToken)) throw errors.forbidden('Token CSRF inválido. Recarga la página.');
  next();
}
