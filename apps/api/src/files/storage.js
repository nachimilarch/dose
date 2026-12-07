import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';

const root = path.resolve(config.STORAGE_DIR);

const MAGIC = [
  { mime: 'image/png', ext: 'png', test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.length > 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
];

/** Detects the real image type from the bytes (never trusts the client's file name or mime). SVG is rejected on purpose. */
export function sniffImage(buffer) {
  return MAGIC.find((m) => m.test(buffer)) || null;
}

function tenantDir(orgId) {
  return path.join(root, String(Number(orgId)));
}

/** Saves a buffer under the company's own folder with a server-generated name. Returns the relative path. */
export async function saveTenantFile(orgId, kind, buffer, ext) {
  if (!/^[a-z]+$/.test(kind) || !/^[a-z0-9]+$/.test(ext)) throw new Error('bad storage args');
  const rel = path.posix.join(String(Number(orgId)), kind, `${crypto.randomUUID()}.${ext}`);
  const abs = path.join(root, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, buffer, { mode: 0o640 });
  return rel;
}

/** Resolves a stored relative path, refusing anything outside this company's folder. */
export function resolveTenantFile(orgId, rel) {
  const abs = path.resolve(root, rel);
  const base = tenantDir(orgId) + path.sep;
  if (!abs.startsWith(base)) return null;
  return abs;
}

export async function deleteTenantFile(orgId, rel) {
  const abs = resolveTenantFile(orgId, rel);
  if (abs) await fs.rm(abs, { force: true });
}
