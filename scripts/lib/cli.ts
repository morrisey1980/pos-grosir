/** Utilitas CLI bersama: parsing flag, deteksi tool, eksekusi proses, sanitasi log. */
import { spawnSync } from 'node:child_process';
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import path from 'node:path';
import { FILE_MODE, fsyncFile, fsyncDir } from './backup-config';

export type FlagKind = 'boolean' | 'string';

export interface CliFlags {
  [name: string]: boolean | string | undefined;
}

/** Parser flag sederhana: --flag, --flag value, --flag=value. Flag unknown ditolak. */
export function parseCliArgs(argv: string[], spec: Record<string, FlagKind>): CliFlags {
  const result: CliFlags = { help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? '';
    if (!token.startsWith('--')) throw new Error(`Argumen tidak dikenal: ${token}`);
    const eq = token.indexOf('=');
    const name = (eq === -1 ? token.slice(2) : token.slice(2, eq)).replace(/^--/, '');
    if (!(name in spec) && name !== 'help') throw new Error(`Flag tidak dikenal: --${name}`);
    if (name === 'help') {
      result.help = true;
      continue;
    }
    const kind = spec[name];
    if (kind === 'boolean') {
      if (eq !== -1) throw new Error(`--${name} tidak menerima nilai`);
      result[name] = true;
      continue;
    }
    let value = eq === -1 ? argv[index + 1] : token.slice(eq + 1);
    if (eq === -1) {
      index += 1;
    }
    if (value === undefined || value.startsWith('--')) throw new Error(`--${name} membutuhkan nilai`);
    value = value.trim();
    if (!value) throw new Error(`--${name} tidak boleh kosong`);
    result[name] = value;
  }
  return result;
}

export function stringFlag(flags: CliFlags, name: string): string | undefined {
  const value = flags[name];
  return typeof value === 'string' ? value : undefined;
}

export function boolFlag(flags: CliFlags, name: string): boolean {
  return flags[name] === true;
}

export function redact(text: string, secrets: Array<string | undefined>): string {
  let output = text;
  for (const secret of secrets) {
    if (!secret || secret.length < 3) continue;
    output = output.split(secret).join('[redacted]');
  }
  // age recipient/public key: tampilkan hanya prefix bila terlanjur masuk error.
  output = output.replace(/age1[0-9a-z]{20,}/gi, (match) => `${match.slice(0, 9)}…[redacted]`);
  return output;
}

export function errorText(error: unknown, secrets: Array<string | undefined> = []): string {
  const raw = error instanceof Error ? (error.message || error.name) : String(error);
  return redact(raw.replace(/\s+/g, ' ').trim().slice(0, 500), secrets);
}

export function toolAvailable(bin: string): boolean {
  const candidate = bin.trim();
  if (!candidate) return false;
  const candidates = candidate.includes('/')
    ? [path.isAbsolute(candidate) ? candidate : path.resolve(candidate)]
    : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, candidate));
  for (const item of candidates) {
    try {
      const info = statSync(item);
      if (!info.isFile()) continue;
      accessSync(item, constants.X_OK);
      return true;
    } catch {
      /* lanjut kandidat berikutnya */
    }
  }
  return false;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  secrets?: Array<string | undefined>;
  timeoutMs?: number;
  /** Environment eksplisit untuk child (mis. RCLONE_CONFIG); default = process.env. */
  env?: NodeJS.ProcessEnv;
}

/** Jalankan binary dengan arg array (tanpa shell); error sudah disanitasi. */
export function runCommand(bin: string, args: string[], options: RunOptions = {}): CommandResult {
  const secrets = [bin, ...args, ...(options.secrets ?? [])];
  const result = spawnSync(bin, args, {
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 10 * 60 * 1000,
    maxBuffer: 8 * 1024 * 1024,
    env: options.env,
  });
  if (result.error) {
    throw new Error(`${path.basename(bin)} gagal dijalankan: ${errorText(result.error, secrets)}`);
  }
  if (result.status !== 0) {
    const detail = errorText(result.stderr || result.stdout || `exit ${String(result.status)}`, secrets);
    throw new Error(`${path.basename(bin)} exit ${String(result.status)}: ${detail}`);
  }
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** Copy file dengan permission 0600 + fsync (untuk artefak backup/offsite). */
export function copyPrivateFile(src: string, dst: string, overwrite = false): void {
  if (!existsSync(src)) throw new Error(`File sumber tidak ditemukan: ${src}`);
  if (existsSync(dst) && !overwrite) throw new Error(`File tujuan sudah ada: ${dst}`);
  mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
  copyFileSync(src, dst);
  chmodSync(dst, FILE_MODE);
  fsyncFile(dst);
  fsyncDir(path.dirname(dst));
}

/**
 * Swap atomik lintas filesystem: rename dulu; bila EXDEV, salin ke file
 * sementara di direktori tujuan lalu rename di filesystem yang sama.
 * Sumber staging dihapus setelah dst final terpasang.
 */
export function atomicReplaceFile(src: string, dst: string): void {
  const dstDir = path.dirname(dst);
  mkdirSync(dstDir, { recursive: true, mode: 0o700 });
  let copied = false;
  try {
    renameSync(src, dst);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // EXDEV = lintas filesystem; EPERM/EACCES = rename ditolak tapi copy masih memungkinkan.
    if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'EACCES') throw error;
    const tmp = path.join(dstDir, `.restore-${process.pid}-${Math.random().toString(36).slice(2)}.db`);
    try {
      copyFileSync(src, tmp);
      copied = true; // sumber harus hilang begitu salinan berhasil dibuat
      chmodSync(tmp, FILE_MODE);
      fsyncFile(tmp);
      renameSync(tmp, dst);
    } catch (swapError) {
      removeIfExists(tmp);
      if (copied) removeIfExists(src);
      throw swapError;
    }
    // rename lintas filesystem / fallback tidak menghapus sumber otomatis.
    removeIfExists(src);
  }
  chmodSync(dst, FILE_MODE);
  fsyncFile(dst);
  fsyncDir(dstDir);
}

/** Hapus file sementara; dipakai di finally. */
export function removeIfExists(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    /* abaikan */
  }
}

const STALE_TMP_PATTERNS = [
  /^pos-.*\.db$/,
  /^pos-.*\.gz$/,
  /^verify-/,
  /^decrypted\.db(\.gz)?$/,
  // Artefak rollback/promosi: .db/.gz plaintext pre-restore & staging restore.
  /^pre-restore-.*\.(db|gz)$/,
  /^restore-.*\.db$/,
];

function isStaleTmpArtifact(name: string): boolean {
  return STALE_TMP_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * Hapus artefak plaintext stale di <backupDir>/.tmp yang lebih tua dari maxAgeMs.
 * Hanya pola yang dikenal agar file job lain yang tidak terkait tidak tersentuh.
 */
export function sweepStaleTmp(backupDir: string, maxAgeMs = 24 * 60 * 60 * 1000): void {
  const tmpDir = path.join(backupDir, '.tmp');
  if (!existsSync(tmpDir)) return;
  const cutoff = Date.now() - maxAgeMs;
  for (const name of readdirSync(tmpDir)) {
    if (!isStaleTmpArtifact(name)) continue;
    const fullPath = path.join(tmpDir, name);
    try {
      const info = statSync(fullPath);
      // mtime saja: ctime berubah saat chmod/sentuhan meta tanpa menandakan job aktif.
      const ageAnchor = info.mtimeMs;
      if (ageAnchor >= cutoff) continue; // job aktif (<24 jam): jangan dihapus
      if (info.isDirectory()) rmSync(fullPath, { recursive: true, force: true });
      else removeIfExists(fullPath);
    } catch {
      /* best effort: jangan gagalkan job utama karena sweeper */
    }
  }
}
