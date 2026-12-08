// One-time codes delivered by Teams (spec §11.2).
import crypto from 'node:crypto';
import { OtpChallenge, User } from '../../db/models.js';
import { sha256, newOtpCode, timingSafeEqualStr } from '../../lib/crypto.js';
import { AppError, errors } from '../../lib/errors.js';
import { addMinutes } from '../../lib/time.js';
import { sendOtp } from '../../notifications/powerAutomate.js';
import { audit, actors } from '../../audit/audit.js';

export const OTP_VALID_MIN = 5;
export const OTP_MAX_ATTEMPTS = 5;
export const RESEND_AFTER_S = 60;
export const MAX_RESENDS_15MIN = 3; // spec §11.2
export const MAX_SENDS_15MIN = 15; // anti-spam ceiling on all codes sent to one user's Teams

export const hashCode = (salt, code) => sha256(salt + code);

export function maskUpn(upn) {
  const [name, domain] = String(upn).split('@');
  if (!domain) return '***';
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}

/** Sliding 15-minute window per user. `field` is otpSends (all codes) or otpResends. */
async function throttle(user, field, max, message) {
  const now = Date.now();
  const recent = (user[field] || []).filter((t) => now - new Date(t) < 15 * 60_000);
  if (recent.length >= max) throw new AppError(429, 'RATE_LIMITED', message);
  recent.push(new Date());
  user[field] = recent;
  await User.updateOne({ _id: user._id }, { $set: { [field]: recent } });
}
const throttleSends = (user) => throttle(user, 'otpSends', MAX_SENDS_15MIN, 'Demasiados códigos solicitados. Espera unos minutos.');

async function deliver(challenge, user, code, { documentCount, ip }) {
  try {
    const { channel } = await sendOtp({ user, code, purpose: challenge.purpose, expiresAt: challenge.expiresAt, documentCount });
    await OtpChallenge.updateOne({ _id: challenge._id }, { $set: { deliveredAt: new Date(), channel } });
    await audit({
      actor: actors.user(user),
      action: 'otp.issued',
      target: { type: 'otpChallenge', id: challenge._id },
      details: { purpose: challenge.purpose, channel, slots: challenge.slotIds.length },
      ip,
    });
    return channel;
  } catch (err) {
    await audit({
      actor: actors.system(),
      action: 'otp.delivery_failed',
      target: { type: 'user', id: user._id },
      details: { purpose: challenge.purpose },
      ip,
    });
    throw new AppError(503, 'OTP_DELIVERY_FAILED', 'No se pudo entregar el código; intenta de nuevo en unos minutos.');
  }
}

/**
 * Create a challenge and deliver its code.
 * @returns {{challengeId, expiresAt, maskedUpn, channel}}
 */
export async function issueOtp(user, purpose, { slotIds = [], context = null, documentCount = 0, ip } = {}) {
  await throttleSends(user);
  const code = newOtpCode();
  const salt = crypto.randomBytes(16).toString('hex');
  const now = new Date();
  const challenge = await OtpChallenge.create({
    userId: user._id,
    purpose,
    slotIds,
    context,
    codeHash: hashCode(salt, code),
    salt,
    expiresAt: addMinutes(now, OTP_VALID_MIN),
    lastSentAt: now,
  });
  const channel = await deliver(challenge, user, code, { documentCount: documentCount || slotIds.length, ip });
  return { challengeId: String(challenge._id), expiresAt: challenge.expiresAt, maskedUpn: maskUpn(user.teamsUpn), channel };
}

/** Resend: new code on the same challenge, after 60 s, within the per-user 15-min budget. */
export async function resendOtp(challengeId, { ip } = {}) {
  const ch = await OtpChallenge.findById(challengeId).catch(() => null);
  if (!ch || ch.usedAt || ch.attempts >= OTP_MAX_ATTEMPTS) throw errors.notFound('Código no válido.');
  if (Date.now() - ch.lastSentAt.getTime() < RESEND_AFTER_S * 1000) {
    throw new AppError(429, 'RATE_LIMITED', `Espera ${RESEND_AFTER_S} segundos para reenviar.`);
  }
  const user = await User.findById(ch.userId);
  await throttle(user, 'otpResends', MAX_RESENDS_15MIN, 'Ya reenviaste el código 3 veces. Espera unos minutos.');
  await throttleSends(user);
  const code = newOtpCode();
  const salt = crypto.randomBytes(16).toString('hex');
  ch.salt = salt;
  ch.codeHash = hashCode(salt, code);
  ch.expiresAt = addMinutes(new Date(), OTP_VALID_MIN);
  ch.lastSentAt = new Date();
  ch.resends += 1;
  await ch.save();
  const channel = await deliver(ch, user, code, { documentCount: ch.slotIds.length, ip });
  return { challengeId: String(ch._id), expiresAt: ch.expiresAt, maskedUpn: maskUpn(user.teamsUpn), channel };
}

/**
 * Verify and consume a challenge (single use, atomic).
 * @param {object} expect  { purpose, userId?, slotIds? } — slotIds must match exactly (binding rule).
 * @returns the consumed challenge
 */
export async function consumeOtp(challengeId, code, expect) {
  const invalid = () => new AppError(401, 'INVALID_CODE', 'Código incorrecto o vencido.');
  let ch;
  try {
    ch = await OtpChallenge.findById(challengeId);
  } catch {
    throw invalid();
  }
  if (!ch || ch.purpose !== expect.purpose || ch.usedAt || ch.expiresAt < new Date() || ch.attempts >= OTP_MAX_ATTEMPTS) throw invalid();
  if (expect.userId && String(ch.userId) !== String(expect.userId)) throw invalid();
  if (expect.slotIds) {
    const a = ch.slotIds.map(String).sort().join(',');
    const b = expect.slotIds.map(String).sort().join(',');
    if (a !== b) throw invalid();
  }
  if (!/^\d{6}$/.test(String(code)) || !timingSafeEqualStr(hashCode(ch.salt, String(code)), ch.codeHash)) {
    await OtpChallenge.updateOne({ _id: ch._id }, { $inc: { attempts: 1 } });
    const left = OTP_MAX_ATTEMPTS - ch.attempts - 1;
    throw new AppError(401, 'INVALID_CODE', left > 0 ? `Código incorrecto. Te quedan ${left} intento(s).` : 'Código anulado. Solicita uno nuevo.');
  }
  const used = await OtpChallenge.findOneAndUpdate({ _id: ch._id, usedAt: null }, { $set: { usedAt: new Date() } }, { returnDocument: 'after' });
  if (!used) throw invalid();
  return used;
}
