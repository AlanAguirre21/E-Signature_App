// Static, protected administrator account ("Administrador Control").
// Its identity and PIN live only in .env (SYSTEM_ADMIN_*). The account is created on the first deployment
// (npm run migrate) and re-synced from .env on every API start. Nobody — admins included — can edit it,
// deactivate it, demote it, reset or change its PIN, or overwrite it through the user import.
import argon2 from 'argon2';
import { config } from '../../config/index.js';
import { Area, Position, User } from '../../db/models.js';
import { audit, actors } from '../../audit/audit.js';
import { AppError } from '../../lib/errors.js';
import { hashPin } from './pin.js';

const AREA = { code: 'SF', name: 'Smart Factory' };
const POSITION = { code: 'ADMIN_CONTROL', title: 'Administrador Control' };

export const isSystemAccount = (user) => Boolean(user?.systemAccount);

export function protectedAccountError() {
  return new AppError(403, 'PROTECTED_ACCOUNT', `La cuenta "${config.systemAdmin.fullName}" está protegida y no puede modificarse.`);
}

/** Throws 403 when the user is the protected system account. */
export function assertNotSystemAccount(user) {
  if (isSystemAccount(user)) throw protectedAccountError();
}

async function findOrCreate(Model, key, doc) {
  return (await Model.findOne({ [key]: doc[key] })) || Model.create(doc).catch(async (err) => {
    if (err.code === 11000) return Model.findOne({ [key]: doc[key] }); // created concurrently by another process
    throw err;
  });
}

/**
 * Create the account, or bring it back in line with .env. Idempotent and safe to run from several
 * processes at once. When a regular user already has the configured Z, that user is taken over.
 */
export async function ensureSystemAdmin({ log = console } = {}) {
  const sa = config.systemAdmin;
  const area = await findOrCreate(Area, 'code', AREA);
  const position = await findOrCreate(Position, 'code', { ...POSITION, areaId: area._id });

  const emailOwner = await User.findOne({ email: sa.email, z: { $ne: sa.z } }, { z: 1 }).lean();
  if (emailOwner) {
    throw new Error(`SYSTEM_ADMIN_EMAIL ${sa.email} already belongs to user ${emailOwner.z}; use another address.`);
  }

  const desired = {
    fullName: sa.fullName,
    email: sa.email,
    teamsUpn: sa.teamsUpn,
    positionId: position._id,
    areaId: area._id,
    managerUserId: null,
    globalRole: 'admin',
    active: true,
    systemAccount: true,
    mustSetPin: false,
    pinAdminLocked: false,
  };

  let user = await User.findOne({ z: sa.z });
  const created = !user;
  const tookOver = Boolean(user && !user.systemAccount);
  if (!user) {
    try {
      user = await User.create({ z: sa.z, ...desired, pinHash: await hashPin(sa.pin), pinChangedAt: new Date() });
    } catch (err) {
      if (err.code !== 11000) throw err;
      user = await User.findOne({ z: sa.z }); // another API instance created it first
    }
  }

  const changed = [];
  if (!created) {
    for (const [k, v] of Object.entries(desired)) {
      if (String(user[k] ?? null) !== String(v ?? null)) {
        user[k] = v;
        changed.push(k);
      }
    }
    const pinMatches = user.pinHash && (await argon2.verify(user.pinHash, sa.pin).catch(() => false));
    if (!pinMatches) {
      user.pinHash = await hashPin(sa.pin);
      user.pinChangedAt = new Date();
      user.pinFailedCount = 0;
      user.pinLockedUntil = null;
      user.pinLockouts = [];
      changed.push('pin');
    }
    if (changed.length) await user.save();
  }

  if (created || changed.length) {
    const action = created ? 'user.system_admin_created' : tookOver ? 'user.system_admin_takeover' : 'user.system_admin_synced';
    await audit({ actor: actors.system(), action, target: { type: 'user', id: user._id }, details: { z: sa.z, fields: changed } });
    log.info?.(`${action}: ${sa.z}${changed.length ? ` (${changed.join(', ')})` : ''}`);
  }
  return user;
}
