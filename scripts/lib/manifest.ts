/** Tipe & loader manifest backup sesuai docs/BACKUP-PLAN.md §5. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { BackupType, BackupConfig } from './backup-config';
import type { RowCounts } from './sqlite-snapshot';

export interface OffsiteInfo {
  provider: 'rclone';
  uploaded: boolean;
  objectKey?: string | null;
  flashdiskPath?: string | null;
  cloudSha256?: string | null;
  offsiteVerified?: boolean;
  skipped?: 'LOCAL_ONLY' | 'OFFSITE_DISABLED';
  failureReason?: string;
}

export interface BackupManifest {
  createdAt: string;
  timezone: string;
  hostname: string;
  appVersion: string;
  gitCommit: string | null;
  dbPath: string;
  /** Nama artefak offsite/ciphertext sesuai contoh plan. */
  snapshotFile: string;
  localSnapshotFile: string;
  compressedFile: string;
  plaintextSha256: string;
  gzipSha256: string;
  ciphertextSha256: string | null;
  sizeBytesPlaintext: number;
  sizeBytesGzip: number;
  sizeBytesCiphertext: number | null;
  encryption: 'age' | 'none';
  compression: 'gzip';
  /** Plaintext .db/.gz hanya ada di .tmp saat job berjalan lalu dihapus. */
  temporaryArtifactsRemoved: boolean;
  integrityCheck: string;
  prismaSchemaHash: string;
  migrationList: string[];
  rowCounts: RowCounts;
  backupType: BackupType;
  retentionClass: BackupType;
  status: 'ok' | 'warning' | 'failed';
  offsite: OffsiteInfo;
}

export interface ArtifactNames {
  plain: string;
  gz: string;
  cipher: string;
  manifest: string;
}

export function namesFor(stamp: string): ArtifactNames {
  return {
    plain: `pos-${stamp}.db`,
    gz: `pos-${stamp}.db.gz`,
    cipher: `pos-${stamp}.db.gz.age`,
    manifest: `pos-${stamp}.manifest.json`,
  };
}

export function manifestPath(backupDir: string, name: string): string {
  const base = name.endsWith('.manifest.json') ? name : `${name}.manifest.json`;
  return path.join(backupDir, 'manifests', base);
}

export function classDir(backupDir: string, backupType: BackupType): string {
  return path.join(backupDir, backupType);
}

export function artifactPath(config: Pick<BackupConfig, 'backupDir'>, manifest: BackupManifest, name: string): string {
  return path.join(classDir(config.backupDir, manifest.retentionClass), path.basename(name));
}

export function loadManifest(filePath: string): BackupManifest {
  if (!existsSync(filePath)) throw new Error(`Manifest tidak ditemukan: ${filePath}`);
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as BackupManifest;
  } catch (error) {
    throw new Error(`Manifest tidak valid JSON: ${filePath} (${error instanceof Error ? error.message : String(error)})`);
  }
}

export function listManifests(backupDir: string): Array<{ path: string; manifest: BackupManifest }> {
  const dir = path.join(backupDir, 'manifests');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.manifest.json'))
    .sort()
    .flatMap((name) => {
      const fullPath = path.join(dir, name);
      try {
        return [{ path: fullPath, manifest: loadManifest(fullPath) }];
      } catch {
        return [];
      }
    });
}

export function manifestTime(manifest: BackupManifest): number {
  const time = Date.parse(manifest.createdAt);
  return Number.isFinite(time) ? time : 0;
}

export function sortManifests<T extends { manifest: BackupManifest }>(items: T[]): T[] {
  return [...items].sort((a, b) => manifestTime(a.manifest) - manifestTime(b.manifest));
}

export function latestManifest(backupDir: string): { path: string; manifest: BackupManifest } | undefined {
  const items = sortManifests(listManifests(backupDir));
  return items[items.length - 1];
}

/** Cari manifest yang merujuk ciphertext tertentu. */
export function findManifestForCipher(backupDir: string, cipherPath: string): BackupManifest | undefined {
  const base = path.basename(cipherPath);
  return listManifests(backupDir).find(({ manifest }) => path.basename(manifest.snapshotFile) === base)?.manifest;
}

/** Nama manifest tanpa ekstensi, dipakai sebagai kunci perbandingan status. */
export function manifestKey(manifest: BackupManifest): string {
  if (manifest.snapshotFile.endsWith('.db.gz.age')) {
    return manifest.snapshotFile.slice(0, -'.db.gz.age'.length);
  }
  if (manifest.snapshotFile.endsWith('.manifest.json')) {
    return manifest.snapshotFile.slice(0, -'.manifest.json'.length);
  }
  return path.basename(manifest.snapshotFile).replace(/\.db(\.gz|\.gz\.age)?$/, '');
}

/** Validasi struktur dasar; bukan pengganti verifikasi checksum. */
export function validateManifestShape(manifest: BackupManifest): string[] {
  const errors: string[] = [];
  const requiredStrings: Array<keyof BackupManifest> = [
    'createdAt',
    'timezone',
    'hostname',
    'appVersion',
    'dbPath',
    'snapshotFile',
    'localSnapshotFile',
    'compressedFile',
    'plaintextSha256',
    'gzipSha256',
    'prismaSchemaHash',
    'integrityCheck',
  ];
  for (const key of requiredStrings) {
    if (typeof manifest[key] !== 'string' || (manifest[key] as string).length === 0) {
      errors.push(`${key} kosong`);
    }
  }
  if (!Number.isFinite(Date.parse(manifest.createdAt))) errors.push('createdAt bukan timestamp valid');
  if (manifest.integrityCheck !== 'ok') errors.push(`integrityCheck=${String(manifest.integrityCheck)}`);
  if (!/^[a-f0-9]{64}$/.test(manifest.plaintextSha256 ?? '')) errors.push('plaintextSha256 bukan sha256');
  if (!/^[a-f0-9]{64}$/.test(manifest.gzipSha256 ?? '')) errors.push('gzipSha256 bukan sha256');
  if (!/^[a-f0-9]{64}$/.test(manifest.ciphertextSha256 ?? '')) errors.push('ciphertextSha256 wajib ada untuk backup sukses');
  if (manifest.temporaryArtifactsRemoved !== true) errors.push('temporaryArtifactsRemoved harus true');
  if (!(manifest.sizeBytesPlaintext > 0)) errors.push('sizeBytesPlaintext bukan positif');
  if (!(manifest.sizeBytesGzip > 0)) errors.push('sizeBytesGzip bukan positif');
  if (!Array.isArray(manifest.migrationList)) errors.push('migrationList bukan array');
  for (const table of ['Sale', 'Product', 'Customer', 'AuditLog'] as const) {
    if (!Number.isFinite(manifest.rowCounts?.[table])) errors.push(`rowCounts.${table} tidak valid`);
  }
  if (!['hourly', 'daily', 'weekly', 'monthly'].includes(manifest.retentionClass)) {
    errors.push('retentionClass tidak valid');
  }
  if (!manifest.offsite || typeof manifest.offsite.uploaded !== 'boolean') {
    errors.push('offsite.uploaded tidak valid');
  }
  return errors;
}
