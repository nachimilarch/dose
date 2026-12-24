import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

/**
 * A second copy of every backup, in an S3 bucket away from the server. On when BACKUP_S3_BUCKET is set.
 * The files are already encrypted with a key from MASTER_KEY before they leave. Access comes from the server's IAM role
 * (or the usual AWS_* variables); it needs s3:PutObject, and s3:GetObject to restore. Old copies are removed by a bucket lifecycle rule,
 * so this server never needs the right to delete them.
 */
export const offsiteEnabled = () => Boolean(config.BACKUP_S3_BUCKET);
export const offsiteKey = (fileName) => `${config.BACKUP_S3_PREFIX.replace(/^\/+|\/+$/g, '')}/${path.basename(fileName)}`;

let client;
async function s3() {
  const sdk = await import('@aws-sdk/client-s3');
  client ??= new sdk.S3Client({ region: config.BACKUP_S3_REGION, ...(config.BACKUP_S3_ENDPOINT ? { endpoint: config.BACKUP_S3_ENDPOINT, forcePathStyle: true } : {}) });
  return { sdk, client };
}

export async function uploadOffsite(file) {
  const { sdk, client: c } = await s3();
  const { size } = await fs.promises.stat(file);
  await c.send(new sdk.PutObjectCommand({ Bucket: config.BACKUP_S3_BUCKET, Key: offsiteKey(file), Body: fs.createReadStream(file), ContentLength: size, ServerSideEncryption: 'AES256' }));
}

export async function downloadOffsite(fileName, dest) {
  const { sdk, client: c } = await s3();
  const r = await c.send(new sdk.GetObjectCommand({ Bucket: config.BACKUP_S3_BUCKET, Key: offsiteKey(fileName) }));
  const { pipeline } = await import('node:stream/promises');
  await pipeline(r.Body, fs.createWriteStream(dest, { mode: 0o600 }));
}
