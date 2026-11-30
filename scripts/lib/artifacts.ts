/** Kompresi (wajib gzip) + enkripsi age + verifikasi artefak. */
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { chmodSync, createReadStream, createWriteStream, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { FILE_MODE, fsyncDir, fsyncFile } from './backup-config';
import { errorText, runCommand, toolAvailable } from './cli';

export async function gzipFile(src: string, dst: string): Promise<void> {
  await pipeline(createReadStream(src), createGzip(), createWriteStream(dst, { mode: FILE_MODE, flags: 'wx' }));
  chmodSync(dst, FILE_MODE);
  fsyncFile(dst);
  fsyncDir(path.dirname(dst));
}

export async function gunzipFile(src: string, dst: string): Promise<void> {
  await pipeline(createReadStream(src), createGunzip(), createWriteStream(dst, { mode: FILE_MODE, flags: 'wx' }));
  chmodSync(dst, FILE_MODE);
  fsyncFile(dst);
  fsyncDir(path.dirname(dst));
}

/** gzip -t equivalent: aliran gunzip harus habis tanpa error. */
export async function assertGzipValid(src: string): Promise<void> {
  const sink = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  await pipeline(createReadStream(src), createGunzip(), sink);
}

export function ageEncrypt(ageBin: string, recipient: string, plaintextGz: string, output: string): void {
  if (!recipient) throw new Error('BACKUP_AGE_RECIPIENT wajib untuk enkripsi offsite');
  runCommand(ageBin, ['-r', recipient, '-o', output, plaintextGz]);
  if (!existsSync(output)) throw new Error('age tidak menghasilkan ciphertext');
}

export function ageDecrypt(ageBin: string, identityFile: string, ciphertext: string, output: string): void {
  if (!identityFile) throw new Error('Identity file wajib untuk dekripsi (--identity / BACKUP_AGE_IDENTITY_FILE)');
  if (!existsSync(identityFile)) throw new Error('Identity file tidak ditemukan');
  runCommand(ageBin, ['-d', '-i', identityFile, '-o', output, ciphertext], { secrets: [identityFile] });
  if (!existsSync(output)) throw new Error('age tidak menghasilkan plaintext saat dekripsi');
}

export interface EncryptionPlan {
  ageBin: string;
  recipient?: string;
  cloudRemote?: string;
  rcloneBin: string;
  rcloneConfig?: string;
  flashdiskDir?: string;
  objectKey: string;
}

/** age wajib juga untuk --local-only: tidak ada plaintext yang dipublikasikan. */
export function assertAgeTool(ageBin: string): void {
  if (!toolAvailable(ageBin)) {
    throw new Error(`binary age tidak ditemukan (${path.basename(ageBin)}); set BACKUP_AGE_BIN atau pasang age`);
  }
}

/** Validasi awal: gagal jelas sebelum snapshot dibuat, tanpa menulis apa pun. */
export function assertOffsiteTools(plan: EncryptionPlan): void {
  assertAgeTool(plan.ageBin);
  if (!toolAvailable(plan.rcloneBin)) {
    throw new Error(`binary rclone tidak ditemukan (${path.basename(plan.rcloneBin)}); set BACKUP_RCLONE_BIN`);
  }
  const errors: string[] = [];
  if (!plan.recipient) errors.push('BACKUP_AGE_RECIPIENT belum disetel');
  if (!plan.cloudRemote) errors.push('BACKUP_CLOUD_REMOTE belum disetel (mis. pos-backup:)');
  if (!plan.flashdiskDir) errors.push('BACKUP_FLASHDISK_DIR belum disetel (mis. /mnt/pos-backup)');
  if (errors.length) throw new Error(`Konfigurasi offsite tidak lengkap: ${errors.join('; ')}`);
  if (plan.flashdiskDir && !existsSync(plan.flashdiskDir)) {
    throw new Error(`BACKUP_FLASHDISK_DIR tidak ditemukan / belum di-mount: ${plan.flashdiskDir}`);
  }
}

export function cloudObjectName(remote: string, objectKey: string): string {
  return remote.endsWith(':') ? `${remote}/${objectKey}` : `${remote.replace(/\/+$/, '')}/${objectKey}`;
}

function rcloneEnv(configPath: string | undefined): NodeJS.ProcessEnv | undefined {
  const config = configPath?.trim();
  return config ? { ...process.env, RCLONE_CONFIG: config } : undefined;
}

export function rcloneUpload(
  rcloneBin: string,
  ciphertext: string,
  remote: string,
  objectKey: string,
  configPath?: string,
): void {
  runCommand(rcloneBin, ['copyto', ciphertext, cloudObjectName(remote, objectKey)], {
    secrets: [remote, configPath],
    env: rcloneEnv(configPath),
  });
}

function unquoteRcloneHashToken(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function parseRcloneHash(stdout: string): string | undefined {
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^([a-f0-9]{64})\s+(.+)$/.exec(trimmed);
    if (match) return match[1]?.toLowerCase();
    const unquoted = unquoteRcloneHashToken(trimmed);
    if (/^[a-f0-9]{64}$/.test(unquoted)) return unquoted.toLowerCase();
  }
  return undefined;
}

function runCommandBuffer(
  bin: string,
  args: string[],
  options: { secrets?: Array<string | undefined>; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Buffer {
  const secrets = [bin, ...args, ...(options.secrets ?? [])];
  const result = spawnSync(bin, args, {
    encoding: 'buffer',
    timeout: options.timeoutMs ?? 10 * 60 * 1000,
    maxBuffer: 16 * 1024 * 1024,
    env: options.env,
  });
  if (result.error) {
    throw new Error(`${path.basename(bin)} gagal dijalankan: ${errorText(result.error, secrets)}`);
  }
  if (result.status !== 0) {
    const detail = errorText(
      Buffer.from(result.stderr ?? '').toString('utf8') ||
        Buffer.from(result.stdout ?? '').toString('utf8') ||
        `exit ${String(result.status)}`,
      secrets,
    );
    throw new Error(`${path.basename(bin)} exit ${String(result.status)}: ${detail}`);
  }
  return Buffer.from(result.stdout ?? []);
}

export async function rcloneReadbackSha256(
  rcloneBin: string,
  remote: string,
  objectKey: string,
  expectedSha256: string,
  expectedSize: number | undefined,
  configPath?: string,
): Promise<string> {
  const target = cloudObjectName(remote, objectKey);
  const secrets = [remote, configPath];
  const env = rcloneEnv(configPath);
  const errors: string[] = [];

  // Prefer cat+hash lokal: deterministik dan tidak bergantung pada --hash support backend.
  try {
    const buffer = runCommandBuffer(rcloneBin, ['cat', target], { secrets, env });
    if (expectedSize !== undefined && buffer.length !== expectedSize) {
      errors.push(`ukuran readback ${buffer.length} != ${expectedSize}`);
    } else {
      const digest = createHash('sha256').update(buffer).digest('hex');
      if (digest !== expectedSha256) errors.push('sha256 readback tidak cocok');
      else return digest;
    }
  } catch (error) {
    errors.push(errorText(error, secrets));
  }

  // Fallback: hashsum SHA256 bila backend/command mendukung.
  try {
    const hashed = runCommand(rcloneBin, ['hashsum', 'SHA256', target], { secrets, env });
    const digest = parseRcloneHash(hashed.stdout);
    if (digest && digest === expectedSha256) return digest;
    if (digest) errors.push('sha256 hashsum tidak cocok');
    else errors.push('output hashsum SHA256 tidak dapat diparse');
  } catch (error) {
    errors.push(errorText(error, secrets));
  }

  throw new Error(`Verifikasi readback offsite gagal: ${errors.join(' | ')}`);
}
