// Teams notifications for document events (spec §10.8, §22.2).
import { User } from '../db/models.js';
import { config } from '../config/index.js';
import { formatDate } from '../lib/time.js';
import { notify } from './powerAutomate.js';

export const portalLink = (doc) => `${config.publicBaseUrl}/d/${doc.code}`;

async function ownerName(doc) {
  if (!doc.ownerUserId) return 'aplicación externa';
  return (await User.findById(doc.ownerUserId, { fullName: 1 }).lean())?.fullName || '—';
}

export async function notifySlotAssigned(doc, slot) {
  const user = await User.findById(slot.resolvedUserId).lean();
  return notify({
    user,
    kind: 'slot_assigned',
    params: { code: doc.code, title: doc.title, owner: await ownerName(doc), date: formatDate(doc.expiresAt) },
    link: portalLink(doc),
  });
}

export async function notifyReminder(doc, slot) {
  const user = await User.findById(slot.resolvedUserId).lean();
  return notify({ user, kind: 'reminder', params: { code: doc.code, title: doc.title, date: formatDate(doc.expiresAt) }, link: portalLink(doc) });
}

export async function notifyCompleted(doc) {
  if (!doc.ownerUserId) return false;
  const user = await User.findById(doc.ownerUserId).lean();
  return notify({ user, kind: 'completed', params: { code: doc.code, title: doc.title }, link: portalLink(doc) });
}

export async function notifyExpired(doc, slot) {
  if (!doc.ownerUserId) return false;
  const [owner, signer] = await Promise.all([User.findById(doc.ownerUserId).lean(), User.findById(slot.resolvedUserId, { fullName: 1 }).lean()]);
  return notify({ user: owner, kind: 'expired', params: { code: doc.code, signer: signer?.fullName || '—' }, link: portalLink(doc) });
}

export async function notifyAdmins(kind, params, link) {
  const admins = await User.find({ globalRole: 'admin', active: true }).lean();
  for (const a of admins) await notify({ user: a, kind, params, link });
}
