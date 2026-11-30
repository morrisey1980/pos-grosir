/**
 * scripts/lib/backup-config.ts
 * Konfigurasi + utilitas dasar untuk job backup/verify/restore/prune.
 *
 * Aturan keras:
 *  - tidak pernah mencetak secret / private key / passphrase;
 *  - path backup tidak boleh menuju web root atau direktori sumber aplikasi;
 *  - semua metadata ditulis atomik (tmp -> fsync -> rename -> fsync dir).
 */
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  createReadStream,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type BackupType = 'hourly' | 'daily' | 'weekly' | 'monthly';

export const BACKUP_TYPES: readonly BackupType[] = ['hourly', 'daily', 'weekly', 'monthly'] as const;

/** Retensi lokal sesuai docs/BACKUP-PLAN.md §7. */
export const RETENTION: Record<BackupType, number> = {
  hourly: 24,
  daily: 14,
  weekly: 8,
  monthly: 12,
};

export const FILE_MODE = 0o600;
export const DIR_MODE = 0o700;
export const DEFAULT_TIMEZONE = 'Asia/Jakarta';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

let cachedLocalEnv: Record<string, string> | null = null;

/**
 * Parser .env minimal (tanpa dependency): hanya dipakai sebagai fallback saat
 * variabel tidak disetel lewat environment proses. Tidak pernah dipakai untuk
 * BACKUP_AGE_IDENTITY_FILE (lihat getRuntimeEnv).
 */
function readLocalEnv(): Record<string, string> {
  if (cachedLocalEnv) return cachedLocalEnv;
  const result: Record<string, string> = {};
  const envPath = path.join(PROJECT_ROOT, '.env');
  if (!existsSync(envPath)) {
    cachedLocalEnv = result;
    return result;
  }
  const raw = readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    let value = match[2] ?? '';
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    result[match[1] as string] = value;
  }
  cachedLocalEnv = result;
  return result;
}

/** Nilai env backup. Secret tidak dibaca dari sini. */
export function getEnv(name: string): string | undefined {
  const fromProcess = process.env[name];
  if (fromProcess !== undefined) return fromProcess;
  return readLocalEnv()[name];
}

/** Hanya environment proses: dipakai untuk identity file / secret restore. */
export function getRuntimeEnv(name: string): string | undefined {
  return process.env[name];
}

export function parseBackupType(value: string | undefined): BackupType {
  const normalized = (value ?? 'hourly').trim().toLowerCase();
  if (!BACKUP_TYPES.includes(normalized as BackupType)) {
    throw new Error(`BACKUP_TYPE tidak valid: "${normalized}" (harus ${BACKUP_TYPES.join('|')})`);
  }
  return normalized as BackupType;
}

/**
 * DATABASE_URL Prisma:
 *  - `file:/var/lib/pos/pos.db` -> `/var/lib/pos/pos.db`
 *  - `file:./dev.db`            -> `<root>/prisma/dev.db`
 *  - path absolut               -> dipakai apa adanya
 */
export function resolveDbPath(rawInput: string | undefined): string {
  const raw = (rawInput ?? getEnv('BACKUP_DB_PATH') ?? getEnv('DATABASE_URL') ?? '').trim();
  if (!raw) {
    throw new Error('Path DB tidak ditemukan: set BACKUP_DB_PATH atau DATABASE_URL');
  }
  let value = raw.startsWith('file:') ? raw.slice('file:'.length) : raw;
  value = value.split(/[?#]/)[0] ?? ''; // buang query/fragment bila ada
  if (!value) throw new Error('DATABASE_URL tidak mengandung path file SQLite');
  if (path.isAbsolute(value)) return path.normalize(value);
  // Prisma mengartikan path relatif terhadap direktori prisma/.
  return path.resolve(PROJECT_ROOT, 'prisma', value);
}

/**
 * Tolak path berbahaya: null byte, traversal, dan lokasi yang bisa di-serve
 * atau merupakan source tree. Mengembalikan path absolut yang sudah normalize.
 */
export function assertSafePath(value: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label} tidak boleh kosong`);
  }
  if (value.includes('\0')) throw new Error(`${label} mengandung null byte`);
  const segments = value.split(/[\\/]/);
  if (segments.includes('..')) throw new Error(`${label} tidak boleh mengandung ".."`);
  const absolute = path.resolve(value);
  for (const name of ['public', '.next', 'src', '.git']) {
    const forbidden = path.join(PROJECT_ROOT, name);
    if (absolute === forbidden || absolute.startsWith(`${forbidden}${path.sep}`)) {
      throw new Error(`${label} tidak boleh berada di ${forbidden}`);
    }
  }
  return absolute;
}

export function fsyncFile(filePath: string): void {
  const fd = openSync(filePath, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function fsyncDir(dirPath: string): void {
  const fd = openSync(dirPath, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function ensurePrivateDir(dirPath: string): string {
  const absolute = assertSafePath(dirPath, 'direktori backup');
  mkdirSync(absolute, { recursive: true, mode: DIR_MODE });
  chmodSync(absolute, DIR_MODE);
  return absolute;
}

export function ensureParentDir(filePath: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true, mode: DIR_MODE });
}

export function atomicWriteFile(filePath: string, contents: string | Buffer, mode = FILE_MODE): void {
  ensureParentDir(filePath);
  const tmp = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`,
  );
  try {
    writeFileSync(tmp, contents, { encoding: typeof contents === 'string' ? 'utf8' : undefined, flag: 'wx', mode });
    chmodSync(tmp, mode);
    fsyncFile(tmp);
    renameSync(tmp, filePath);
    fsyncDir(path.dirname(filePath));
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      /* tmp mungkin sudah tidak ada */
    }
    throw error;
  }
}

export function atomicWriteJson(filePath: string, value: unknown): void {
  atomicWriteFile(filePath, `${JSON.stringify(value, null, 2)}\n`, FILE_MODE);
}

export function atomicRename(src: string, dst: string): void {
  ensureParentDir(dst);
  const srcDir = path.dirname(src);
  const dstDir = path.dirname(dst);
  renameSync(src, dst);
  fsyncDir(dstDir);
  if (srcDir !== dstDir) fsyncDir(srcDir);
}

export function atomicSymlink(target: string, linkPath: string): void {
  ensureParentDir(linkPath);
  const tmp = path.join(
    path.dirname(linkPath),
    `.${path.basename(linkPath)}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`,
  );
  try {
    symlinkSync(target, tmp);
    renameSync(tmp, linkPath);
    fsyncDir(path.dirname(linkPath));
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      /* abaikan */
    }
    throw error;
  }
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

export function readPackageVersion(): string {
  const pkg = JSON.parse(readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8')) as { version?: string };
  if (!pkg.version) throw new Error('package.json tidak memiliki version');
  return pkg.version;
}

export function schemaHashAndMigrations(): { prismaSchemaHash: string; migrationList: string[] } {
  const schemaPath = path.join(PROJECT_ROOT, 'prisma', 'schema.prisma');
  if (!existsSync(schemaPath)) throw new Error(`Schema Prisma tidak ditemukan: ${schemaPath}`);
  const prismaSchemaHash = createHash('sha256').update(readFileSync(schemaPath)).digest('hex');
  const migrationsRoot = path.join(PROJECT_ROOT, 'prisma', 'migrations');
  const migrationList = existsSync(migrationsRoot)
    ? readdirSync(migrationsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];
  return { prismaSchemaHash, migrationList };
}

interface ZonedParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
  offset: string;
}

function offsetFromDate(date: Date, parts: Omit<ZonedParts, 'offset'>): string {
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  const minutes = Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

function zonedParts(date: Date, timezone: string): ZonedParts {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZoneName: 'longOffset',
    });
  } catch {
    throw new Error(`Zona waktu tidak valid: ${timezone}`);
  }
  const raw = formatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string => raw.find((item) => item.type === type)?.value ?? '';
  const base: Omit<ZonedParts, 'offset'> = {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour') === '24' ? '00' : part('hour'),
    minute: part('minute'),
    second: part('second'),
  };
  if (!base.year || !base.month || !base.day) throw new Error(`Gagal memformat waktu untuk ${timezone}`);
  const tzName = part('timeZoneName');
  const match = /^GMT([+-])(\d{2}):?(\d{2})$/.exec(tzName);
  const offset = match ? `${match[1]}${match[2]}:${match[3]}` : offsetFromDate(date, base);
  return { ...base, offset };
}

export function nowIsoWithTz(date = new Date(), timezone = DEFAULT_TIMEZONE): string {
  const p = zonedParts(date, timezone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${p.offset}`;
}

export interface LocalTimeStamp {
  /** `YYYYMMDD-HHMMSS` sesuai zona waktu backup. */
  stamp: string;
  year: string;
  month: string;
  day: string;
  createdAt: string;
}

export function localTimeStamp(date = new Date(), timezone = DEFAULT_TIMEZONE): LocalTimeStamp {
  const p = zonedParts(date, timezone);
  return {
    stamp: `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`,
    year: p.year,
    month: p.month,
    day: p.day,
    createdAt: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${p.offset}`,
  };
}

export interface BackupConfig {
  projectRoot: string;
  backupDir: string;
  dbPath: string;
  backupType: BackupType;
  timezone: string;
  ageRecipient?: string;
  ageBin: string;
  rcloneBin: string;
  rcloneConfig?: string;
  cloudRemote?: string;
  flashdiskDir?: string;
  offsiteRequired: boolean;
}

export interface ConfigOverrides {
  backupDir?: string;
  dbPath?: string;
  backupType?: BackupType;
}

function envFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  throw new Error(`BACKUP_OFFSITE_REQUIRED tidak valid: "${value}" (pakai 0|1)`);
}

export function loadConfig(overrides: ConfigOverrides = {}): BackupConfig {
  const backupDir = assertSafePath(overrides.backupDir ?? getEnv('BACKUP_DIR') ?? '/var/backups/pos', 'BACKUP_DIR');
  const dbPath = assertSafePath(resolveDbPath(overrides.dbPath), 'BACKUP_DB_PATH');
  if (backupDir === dbPath) throw new Error('BACKUP_DIR tidak boleh sama dengan DB path');
  const ageBin = (getEnv('BACKUP_AGE_BIN') ?? 'age').trim() || 'age';
  const rcloneBin = (getEnv('BACKUP_RCLONE_BIN') ?? 'rclone').trim() || 'rclone';
  return {
    projectRoot: PROJECT_ROOT,
    backupDir,
    dbPath,
    backupType: overrides.backupType ?? parseBackupType(getEnv('BACKUP_TYPE')),
    timezone: (getEnv('BACKUP_TZ') ?? DEFAULT_TIMEZONE).trim() || DEFAULT_TIMEZONE,
    ageRecipient: getEnv('BACKUP_AGE_RECIPIENT')?.trim() || undefined,
    ageBin,
    rcloneBin,
    rcloneConfig: (getEnv('BACKUP_RCLONE_CONFIG') ?? '/etc/pos/rclone.conf').trim() || '/etc/pos/rclone.conf',
    cloudRemote: getEnv('BACKUP_CLOUD_REMOTE')?.trim() || undefined,
    flashdiskDir: getEnv('BACKUP_FLASHDISK_DIR')?.trim() || undefined,
    offsiteRequired: envFlag(getEnv('BACKUP_OFFSITE_REQUIRED'), true),
  };
}

/** Ringkas recipient untuk log: tidak pernah menampilkan kunci penuh. */
export function shortRecipient(recipient: string | undefined): string {
  if (!recipient) return '<unset>';
  if (recipient.length <= 16) return `${recipient.slice(0, 4)}…`;
  return `${recipient.slice(0, 9)}…${recipient.slice(-4)}`;
}
