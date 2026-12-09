// PIN rules, hashing and lockouts (spec FR-AUTH-03/04, §11.3).
import argon2 from 'argon2';
import { User } from '../../db/models.js';
import { audit, actors } from '../../audit/audit.js';
import { AppError, errors } from '../../lib/errors.js';
import { addMinutes } from '../../lib/time.js';

const ARGON = { type: argon2.argon2id, memoryCost: 64 * 1024, timeCost: 3, parallelism: 1 };

export const MAX_FAILS = 5;
export const LOCK_MINUTES = 15;
export const LOCKOUTS_FOR_ADMIN_LOCK = 3;

/** Returns null when valid, otherwise a Spanish message. */
export function pinRuleViolation(pin, z) {
  if (!/^\d{6}$/.test(pin)) return 'El PIN debe tener exactamente 6 dígitos.';
  if (/^(\d)\1{5}$/.test(pin)) return 'El PIN no puede ser el mismo dígito repetido.';
  const d = [...pin].map(Number);
  const asc = d.every((v, i) => i === 0 || v === d[i - 1] + 1);
  const desc = d.every((v, i) => i === 0 || v === d[i - 1] - 1);
  if (asc || desc) return 'El PIN no puede ser una secuencia ascendente o descendente.';
  const zDigits = String(z || '').replace(/\D/g, '');
  if (zDigits && (pin === zDigits || (zDigits.length >= 6 && zDigits.includes(pin)))) {
    return 'El PIN no puede ser igual a los dígitos de tu Z.';
  }
  return null;
}

export const hashPin = (pin) => argon2.hash(pin, ARGON);

// Constant-ish work when the user does not exist, so timing does not reveal valid Z values.
let dummyHash;
async function dummyVerify(pin) {
  dummyHash ||= await argon2.hash('000000-dummy', ARGON);
  await argon2.verify(dummyHash, String(pin)).catch(() => false);
}

/**
 * Verify a PIN with lockout handling. Throws generic INVALID_CREDENTIALS, or PIN_LOCKED.
 * @returns the user document
 */
export async function verifyPinOrThrow(user, pin, { ip } = {}) {
  if (!user || !user.active || !user.pinHash) {
    await dummyVerify(pin);
    throw errors.invalidCredentials();
  }
  const now = new Date();
  if (user.pinAdminLocked) {
    throw new AppError(423, 'PIN_LOCKED', 'Tu PIN está bloqueado. Pide a un administrador que lo restablezca.', { adminReset: true });
  }
  if (user.pinLockedUntil && user.pinLockedUntil > now) {
    throw new AppError(423, 'PIN_LOCKED', 'PIN bloqueado temporalmente por intentos fallidos.', { until: user.pinLockedUntil });
  }
  const ok = await argon2.verify(user.pinHash, String(pin)).catch(() => false);
  if (ok) {
    if (user.pinFailedCount) await User.updateOne({ _id: user._id }, { $set: { pinFailedCount: 0 } });
    return user;
  }

  const fails = (user.pinFailedCount || 0) + 1;
  if (fails < MAX_FAILS) {
    await User.updateOne({ _id: user._id }, { $set: { pinFailedCount: fails } });
    await audit({ actor: actors.user(user), action: 'pin.failed', target: { type: 'user', id: user._id }, details: { fails }, ip });
    throw errors.invalidCredentials();
  }
  const recent = (user.pinLockouts || []).filter((t) => now - new Date(t) < 24 * 3600_000);
  recent.push(now);
  // The protected system account only gets temporary lockouts: no one may reset its PIN, so a permanent lock would be final.
  const adminLock = recent.length >= LOCKOUTS_FOR_ADMIN_LOCK && !user.systemAccount;
  await User.updateOne(
    { _id: user._id },
    { $set: { pinFailedCount: 0, pinLockedUntil: addMinutes(now, LOCK_MINUTES), pinLockouts: recent, pinAdminLocked: adminLock } },
  );
  await audit({
    actor: actors.user(user),
    action: adminLock ? 'pin.admin_locked' : 'pin.locked',
    target: { type: 'user', id: user._id },
    details: { lockoutsIn24h: recent.length },
    ip,
  });
  throw new AppError(
    423,
    'PIN_LOCKED',
    adminLock
      ? 'Tu PIN está bloqueado. Pide a un administrador que lo restablezca.'
      : `Demasiados intentos fallidos. PIN bloqueado por ${LOCK_MINUTES} minutos.`,
    adminLock ? { adminReset: true } : { until: addMinutes(now, LOCK_MINUTES) },
  );
}
