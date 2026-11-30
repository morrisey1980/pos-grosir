/** backup-status.json + log operasional (bukan AuditLog aplikasi). */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, FILE_MODE } from './backup-config';
import { redact } from './cli';
import { manifestKey, type BackupManifest } from './manifest';

export interface BackupStatus {
  lastSuccessAt: string | null;
  lastSuccessFile: string | null;
  lastSuccessType: string | null;
  lastIntegrity: string | null;
  lastOffsiteUpload: 'ok' | 'failed' | 'SKIPPED_LOCAL_ONLY' | null;
  lastFailureAt: string | null;
  lastFailureReason: string | null;
  lastStatus?: 'ok' | 'warning' | 'failed';
}

export const EMPTY_STATUS: BackupStatus = {
  lastSuccessAt: null,
  lastSuccessFile: null,
  lastSuccessType: null,
  lastIntegrity: null,
  lastOffsiteUpload: null,
  lastFailureAt: null,
  lastFailureReason: null,
  lastStatus: undefined,
};

export function statusPath(backupDir: string): string {
  return path.join(backupDir, 'backup-status.json');
}

export function readStatus(backupDir: string): BackupStatus {
  const file = statusPath(backupDir);
  if (!existsSync(file)) return { ...EMPTY_STATUS };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<BackupStatus>;
    return { ...EMPTY_STATUS, ...parsed };
  } catch {
    return { ...EMPTY_STATUS };
  }
}

export function writeStatus(backupDir: string, status: BackupStatus): void {
  atomicWriteJson(statusPath(backupDir), status);
}

export function recordSuccess(
  backupDir: string,
  input: {
    at: string;
    fileName: string;
    backupType: string;
    integrity: string;
    offsite: BackupStatus['lastOffsiteUpload'];
  },
): void {
  const current = readStatus(backupDir);
  writeStatus(backupDir, {
    ...current,
    lastSuccessAt: input.at,
    lastSuccessFile: input.fileName,
    lastSuccessType: input.backupType,
    lastIntegrity: input.integrity,
    lastOffsiteUpload: input.offsite,
    lastFailureAt: null,
    lastFailureReason: null,
    lastStatus: input.offsite === 'ok' ? 'ok' : 'warning',
  });
}

export function recordFailure(backupDir: string, at: string, reason: string): void {
  const current = readStatus(backupDir);
  writeStatus(backupDir, {
    ...current,
    lastFailureAt: at,
    lastFailureReason: reason.slice(0, 500),
    lastStatus: 'failed',
  });
}

export interface LogInput {
  operation: 'backup' | 'verify' | 'restore' | 'promote' | 'prune';
  type?: string;
  file?: string;
  bytes?: number;
  status: 'ok' | 'warning' | 'failed';
  detail?: string;
  secrets?: Array<string | undefined>;
}

/** Baris log datar, mudah dibaca grep; secret disanitasi. */
export function logOperation(backupDir: string, input: LogInput): void {
  const logDir = path.join(backupDir, 'logs');
  const file = path.join(logDir, 'backup.log');
  const clean = (value: string | undefined): string => redact(value ?? '-', input.secrets ?? []).replace(/[\r\n|]+/g, ' ').slice(0, 300);
  const line = [
    new Date().toISOString(),
    `op=${input.operation}`,
    `type=${clean(input.type)}`,
    `file=${clean(input.file)}`,
    `bytes=${input.bytes ?? '-'}`,
    `status=${input.status}`,
    `detail=${clean(input.detail)}`,
  ].join(' | ');
  appendFileSync(file, `${line}\n`, { encoding: 'utf8', mode: FILE_MODE });
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Status dianggap "valid" untuk prune bila sukses terakhir masih bisa dilacak dan segar. */
export function statusAllowsPrune(backupDir: string): { ok: boolean; reason: string } {
  const status = readStatus(backupDir);
  if (!status.lastSuccessAt || !Number.isFinite(Date.parse(status.lastSuccessAt))) {
    return { ok: false, reason: 'backup-status.json tidak memiliki lastSuccessAt yang valid' };
  }
  const maxAgeHours = parsePositiveInt(process.env.BACKUP_MAX_STATUS_AGE_HOURS, 25);
  const ageMs = Date.now() - Date.parse(status.lastSuccessAt);
  if (ageMs > maxAgeHours * 60 * 60 * 1000) {
    return { ok: false, reason: `lastSuccessAt lebih tua dari ${maxAgeHours} jam` };
  }
  if (status.lastIntegrity !== 'ok') {
    return { ok: false, reason: 'lastIntegrity bukan ok' };
  }
  if (status.lastOffsiteUpload === 'failed') {
    return { ok: false, reason: 'lastOffsiteUpload=failed' };
  }
  if (status.lastFailureAt && Date.parse(status.lastFailureAt) > Date.parse(status.lastSuccessAt)) {
    return { ok: false, reason: 'kegagalan terakhir lebih baru daripada sukses terakhir' };
  }
  if (!status.lastSuccessFile) {
    return { ok: false, reason: 'lastSuccessFile kosong' };
  }
  const candidates = [status.lastSuccessFile, manifestKeyFromFileName(status.lastSuccessFile)];
  const file = candidates
    .map((name) => path.join(backupDir, 'manifests', name))
    .find((candidate) => existsSync(candidate));
  if (!file) {
    return { ok: false, reason: `manifest lastSuccessFile tidak ditemukan (${status.lastSuccessFile})` };
  }
  return { ok: true, reason: 'ok' };
}

function manifestKeyFromFileName(fileName: string): string {
  const base = path.basename(fileName);
  const stamp = manifestKey({ snapshotFile: base } as BackupManifest);
  return `${stamp}.manifest.json`;
}

/** Dipakai prune: pastikan file yang akan dihapus benar-benar di dalam backup dir. */
export function safeBackupChild(backupDir: string, relative: string): string {
  const resolvedBackup = path.resolve(backupDir);
  const target = path.resolve(resolvedBackup, relative);
  if (target === resolvedBackup || !target.startsWith(`${resolvedBackup}${path.sep}`)) {
    throw new Error(`Path artefak di luar backup dir: ${relative}`);
  }
  if (relative.split(/[\\/]/).includes('..')) throw new Error(`Path artefak mengandung "..": ${relative}`);
  return target;
}

/** Tulis status awal kosong secara atomik bila belum ada. */
export function ensureStatusFile(backupDir: string): void {
  if (!existsSync(statusPath(backupDir))) atomicWriteFile(statusPath(backupDir), `${JSON.stringify(EMPTY_STATUS, null, 2)}\n`);
}
