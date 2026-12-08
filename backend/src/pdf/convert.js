// DOCX → PDF with LibreOffice headless (spec §18.3).
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../config/index.js';
import { AppError } from '../lib/errors.js';

const TIMEOUT_MS = 60_000;

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else {
    try {
      process.kill(-child.pid, 'SIGKILL'); // whole process group (spawned detached)
    } catch {
      child.kill('SIGKILL');
    }
  }
}

/**
 * Convert DOCX bytes to PDF bytes inside `tmpDir`, with a per-job LibreOffice profile so
 * several conversions can run in parallel.
 */
export async function convertDocxToPdf(docxBytes, tmpDir) {
  const input = path.join(tmpDir, 'input.docx');
  await fs.writeFile(input, docxBytes);
  const profile = pathToFileURL(path.join(tmpDir, 'lo_profile')).href;
  const args = [
    '--headless',
    '--norestore',
    '--nolockcheck',
    `-env:UserInstallation=${profile}`,
    '--convert-to',
    'pdf:writer_pdf_Export',
    '--outdir',
    tmpDir,
    input,
  ];

  await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(config.sofficePath, args, { detached: process.platform !== 'win32', stdio: 'ignore', windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      killTree(child);
      reject(new AppError(422, 'CONVERSION_TIMEOUT', 'La conversión del DOCX tardó demasiado (más de 60 s).'));
    }, TIMEOUT_MS);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(
        err.code === 'ENOENT'
          ? new AppError(503, 'CONVERSION_UNAVAILABLE', 'LibreOffice no está instalado en el servidor; no se pueden convertir archivos DOCX.')
          : err,
      );
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new AppError(422, 'CONVERSION_FAILED', `La conversión del DOCX falló (código ${code}).`));
    });
  });

  const out = path.join(tmpDir, 'input.pdf');
  try {
    return await fs.readFile(out);
  } catch {
    throw new AppError(422, 'CONVERSION_FAILED', 'La conversión del DOCX no produjo un PDF.');
  }
}
