// Role resolution (spec §14.6).
import { SignatureRole, User } from '../../db/models.js';
import { AppError } from '../../lib/errors.js';
import { RESERVED_ROLES } from '../../pdf/anchors.js';

export function activeDelegate(role, now = new Date()) {
  return Boolean(role.delegateUserId && role.delegateFrom && role.delegateUntil && role.delegateFrom <= now && role.delegateUntil >= now);
}

/** Throws UNKNOWN_ROLE listing keys that are neither reserved nor stored active roles. */
export async function assertKnownRoles(roleKeys) {
  const stored = roleKeys.filter((k) => !k.startsWith('@'));
  const badReserved = roleKeys.filter((k) => k.startsWith('@') && !RESERVED_ROLES.includes(k));
  const found = await SignatureRole.find({ key: { $in: stored }, active: true }, { key: 1 }).lean();
  const unknown = [...new Set([...badReserved, ...stored.filter((k) => !found.some((r) => r.key === k))])];
  if (unknown.length) {
    throw new AppError(422, 'UNKNOWN_ROLE', `Rol(es) de firma desconocido(s): ${unknown.join(', ')}.`, { unknown });
  }
}

/**
 * Resolve a role key to an active user for a document.
 * @returns {Promise<{user, roleLabel}>}
 */
export async function resolveRole(roleKey, doc, now = new Date()) {
  const unassigned = (msg) => new AppError(422, 'ROLE_UNASSIGNED', msg, { roleKey });
  if (roleKey === '@owner' || roleKey === '@manager') {
    if (!doc.ownerUserId) throw unassigned(`El documento no tiene un solicitante, no se puede resolver ${roleKey}.`);
    const owner = await User.findById(doc.ownerUserId);
    if (roleKey === '@owner') {
      if (!owner?.active) throw unassigned('El solicitante no está activo.');
      return { user: owner, roleLabel: 'Solicitante' };
    }
    const mgr = owner?.managerUserId ? await User.findById(owner.managerUserId) : null;
    if (!mgr?.active) throw unassigned('El solicitante no tiene un jefe directo activo registrado.');
    return { user: mgr, roleLabel: 'Jefe directo' };
  }
  const role = await SignatureRole.findOne({ key: roleKey, active: true });
  if (!role) throw new AppError(422, 'UNKNOWN_ROLE', `Rol de firma desconocido: ${roleKey}.`, { unknown: [roleKey] });
  const userId = activeDelegate(role, now) ? role.delegateUserId : role.holderUserId;
  const user = await User.findById(userId);
  if (!user?.active) throw unassigned(`El rol ${role.label} no tiene un titular activo.`);
  return { user, roleLabel: role.label };
}

/** Label for a role key without resolving (for display). */
export async function roleLabel(roleKey) {
  if (roleKey === '@owner') return 'Solicitante';
  if (roleKey === '@manager') return 'Jefe directo';
  return (await SignatureRole.findOne({ key: roleKey }, { label: 1 }).lean())?.label || roleKey;
}
