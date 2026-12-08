// File storage on the server disk (spec §23). Write rule: tmp → fsync → rename → chmod 0440.
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config/index.js';

export const dirs = {
  root: config.dataDir,
  documents: path.join(config.dataDir, 'documents'),
  signatures: path.join(config.dataDir, 'signatures'),
  tmp: path.join(config.dataDir, 'tmp'),
  orphans: path.join(config.dataDir, 'tmp', 'orphans'),
};

export async function ensureDirs() {
  for (const d of Object.values(dirs)) await fs.mkdir(d, { recursive: true });
}

/** Paths in the DB are stored relative to DATA_DIR so the data folder can move. */
export const abs = (rel) => {
  const p = path.resolve(config.dataDir, rel);
  if (!p.startsWith(path.resolve(config.dataDir))) throw new Error('Path escapes data dir');
  return p;
};
export const rel = (absPath) => path.relative(config.dataDir, absPath).split(path.sep).join('/');

export function documentDir(documentId, createdAt = new Date()) {
  const d = new Date(createdAt);
  const y = String(d.getUTCFullYear());
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return rel(path.join(dirs.documents, y, m, String(documentId)));
}

export const versionFileName = (n) => `v${String(n).padStart(3, '0')}.pdf`;

export async function newTmpDir(prefix = 'job') {
  await fs.mkdir(dirs.tmp, { recursive: true });
  return fs.mkdtemp(path.join(dirs.tmp, `${prefix}_`));
}

/**
 * Atomic write. `mode` 0o440 for immutable files (published versions, originals, signature images).
 * Refuses to overwrite an existing immutable file.
 */
export async function writeFileAtomic(relPath, data, { mode = 0o440, overwrite = false } = {}) {
  const target = abs(relPath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  if (!overwrite && fssync.existsSync(target)) throw new Error(`Refusing to overwrite ${relPath}`);
  const tmp = path.join(dirs.tmp, `w_${crypto.randomBytes(8).toString('hex')}`);
  await fs.mkdir(dirs.tmp, { recursive: true });
  const fh = await fs.open(tmp, 'w', 0o640);
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }
  if (overwrite && fssync.existsSync(target)) await fs.chmod(target, 0o640).catch(() => {});
  await fs.rename(tmp, target);
  await fs.chmod(target, mode).catch(() => {}); // chmod is advisory on Windows
  return relPath;
}

export const readFile = (relPath) => fs.readFile(abs(relPath));
export const fileExists = (relPath) => fssync.existsSync(abs(relPath));

export async function removeDir(relPath) {
  const p = abs(relPath);
  // Read-only files must be made writable first on some platforms.
  const walk = async (d) => {
    for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else await fs.chmod(full, 0o640).catch(() => {});
    }
  };
  await walk(p);
  await fs.rm(p, { recursive: true, force: true });
}

/** Remove tmp entries older than maxAgeMs (hourly job, spec §23.1). */
export async function cleanupTmp(maxAgeMs = 3600_000) {
  let removed = 0;
  const now = Date.now();
  for (const e of await fs.readdir(dirs.tmp, { withFileTypes: true }).catch(() => [])) {
    if (e.name === 'orphans') continue;
    const full = path.join(dirs.tmp, e.name);
    const st = await fs.stat(full).catch(() => null);
    if (st && now - st.mtimeMs > maxAgeMs) {
      await fs.rm(full, { recursive: true, force: true }).catch(() => {});
      removed += 1;
    }
  }
  return removed;
}
