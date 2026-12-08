// Append-only audit log with a SHA-256 hash chain (spec §8.12).
// Concurrency: entries are chained by reading the last entry and inserting seq+1 under a unique
// index; if another process wins the race, the insert fails with a duplicate key and is retried.
import { AuditLog } from '../db/models.js';
import { canonicalJSON, sha256 } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';

export const GENESIS_HASH = '0'.repeat(64);

const str = (v) => (v === null || v === undefined ? v : String(v));

export function hashEntry(entry) {
  const { seq, ts, actor, action, target, details, ip, prevHash } = entry;
  return sha256(prevHash + canonicalJSON({ seq, ts, actor, action, target, details, ip }));
}

/** Actor helpers */
export const actors = {
  user: (u) => ({ type: 'user', id: str(u._id), z: u.z }),
  app: (a) => ({ type: 'app', id: str(a._id), z: null }),
  system: () => ({ type: 'system', id: 'system', z: null }),
  anonymous: () => ({ type: 'anonymous', id: null, z: null }),
};

/**
 * Write an audit entry.
 * @param {{actor, action: string, target?: {type, id}, details?: object, ip?: string}} e
 */
export async function audit({ actor, action, target = null, details = {}, ip = null }) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const last = await AuditLog.findOne({}, { seq: 1, hash: 1 }).sort({ seq: -1 }).lean();
    const entry = {
      seq: (last?.seq || 0) + 1,
      ts: new Date(),
      actor: { type: actor.type, id: str(actor.id) ?? null, z: actor.z ?? null },
      action,
      target: target ? { type: target.type, id: str(target.id) } : { type: null, id: null },
      details: JSON.parse(canonicalJSON(details || {})),
      ip: ip || null,
      prevHash: last?.hash || GENESIS_HASH,
    };
    entry.hash = hashEntry(entry);
    try {
      await AuditLog.create(entry);
      return entry;
    } catch (err) {
      if (err?.code === 11000) continue; // lost the race for this seq, retry on top of the new head
      throw err;
    }
  }
  logger.error({ action }, 'audit: could not append after 20 attempts');
  throw new Error('Audit log contention');
}

/** Recompute the whole chain. Returns { ok, checked, brokenAt? }. */
export async function verifyAuditChain() {
  let prevHash = GENESIS_HASH;
  let expectedSeq = 1;
  let checked = 0;
  const cursor = AuditLog.find({}).sort({ seq: 1 }).lean().cursor();
  for await (const e of cursor) {
    const recomputed = hashEntry({ ...e, ts: new Date(e.ts) });
    if (e.seq !== expectedSeq || e.prevHash !== prevHash || e.hash !== recomputed) {
      return { ok: false, checked, brokenAt: e.seq };
    }
    prevHash = e.hash;
    expectedSeq += 1;
    checked += 1;
  }
  return { ok: true, checked };
}
