#!/usr/bin/env -S npx tsx
/** Retensi lokal 24/14/8/12. Tidak pernah menghapus backup sukses terbaru. */
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import {
  assertSafePath,
  BACKUP_TYPES,
  ensurePrivateDir,
  getEnv,
  RETENTION,
  sha256File,
} from './lib/backup-config';
import { boolFlag, errorText, parseCliArgs, stringFlag, sweepStaleTmp } from './lib/cli';
import {
  loadManifest,
  manifestKey,
  manifestTime,
  validateManifestShape,
  type BackupManifest,
} from './lib/manifest';
import { logOperation, readStatus, safeBackupChild, statusAllowsPrune } from './lib/state';

const FLAG_SPEC = {
  'dry-run': 'boolean',
  'backup-dir': 'string',
} as const;

const USAGE = `Usage: tsx scripts/prune.ts [--dry-run] [--backup-dir <path>]
`;

interface Entry {
  path: string;
  manifest: BackupManifest;
}

interface Review {
  path: string;
  reasons: string[];
}

function tryUnlink(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  unlinkSync(filePath);
  return true;
}

function artifactPath(backupDir: string, manifest: BackupManifest): string {
  const relative = path.join(manifest.retentionClass, path.basename(manifest.snapshotFile));
  return safeBackupChild(backupDir, relative);
}

async function main(): Promise<void> {
  const flags = parseCliArgs(process.argv.slice(2), FLAG_SPEC);
  if (flags.help) {
    process.stdout.write(USAGE);
    return;
  }
  const dryRun = boolFlag(flags, 'dry-run');
  const backupDir = assertSafePath(stringFlag(flags, 'backup-dir') ?? getEnv('BACKUP_DIR') ?? '/var/backups/pos', 'BACKUP_DIR');

  // Best effort: sweeper tidak boleh menggagalkan prune; artefak aktif (<24 jam) dilewati.
  try {
    sweepStaleTmp(backupDir);
  } catch {
    /* abaikan */
  }

  const gate = statusAllowsPrune(backupDir);
  if (!gate.ok) throw new Error(`Prune ditolak: ${gate.reason}`);
  ensurePrivateDir(path.join(backupDir, 'logs'));

  const manifestDir = path.join(backupDir, 'manifests');
  const files = existsSync(manifestDir)
    ? readdirSync(manifestDir).filter((name) => name.endsWith('.manifest.json')).sort()
    : [];
  const valid: Entry[] = [];
  const review: Review[] = [];

  for (const name of files) {
    const fullPath = path.join(manifestDir, name);
    let manifest: BackupManifest;
    try {
      manifest = loadManifest(fullPath);
    } catch (error) {
      review.push({ path: fullPath, reasons: [`manifest tidak bisa dibaca: ${errorText(error)}`] });
      continue;
    }
    const reasons = validateManifestShape(manifest);
    if (!['ok', 'warning'].includes(manifest.status)) reasons.push(`status=${String(manifest.status)}`);
    const cipher = artifactPath(backupDir, manifest);
    if (!existsSync(cipher) || statSync(cipher).size <= 0) {
      reasons.push('ciphertext tidak ada/berukuran nol');
    } else {
      const digest = await sha256File(cipher);
      if (digest !== manifest.ciphertextSha256 || statSync(cipher).size !== manifest.sizeBytesCiphertext) {
        reasons.push('checksum/ukuran ciphertext tidak cocok');
      }
    }
    if (reasons.length) review.push({ path: fullPath, reasons });
    else valid.push({ path: fullPath, manifest });
  }

  const status = readStatus(backupDir);
  const statusKey = manifestKey({ snapshotFile: status.lastSuccessFile ?? '' } as BackupManifest);
  const statusEntry = valid.find((entry) => manifestKey(entry.manifest) === statusKey);
  if (!statusEntry) {
    throw new Error('Manifest backup sukses terakhir tidak valid; prune dibatalkan dan tidak ada file dihapus');
  }

  const sorted = [...valid].sort(
    (a, b) => manifestTime(a.manifest) - manifestTime(b.manifest) || path.basename(a.path).localeCompare(path.basename(b.path)),
  );
  const newest = sorted[sorted.length - 1];
  const keepPaths = new Set<string>([newest.path, statusEntry.path]);
  const toDelete = new Map<string, Entry>();

  for (const type of BACKUP_TYPES) {
    const items = sorted.filter((entry) => entry.manifest.retentionClass === type);
    const keep = items.slice(-RETENTION[type]);
    for (const entry of keep) keepPaths.add(entry.path);
    for (const entry of items) {
      if (keepPaths.has(entry.path)) continue;
      toDelete.set(entry.path, entry);
    }
  }

  const orderedDeletes = [...toDelete.values()].sort(
    (a, b) => manifestTime(a.manifest) - manifestTime(b.manifest) || path.basename(a.path).localeCompare(path.basename(b.path)),
  );

  process.stdout.write(`[prune] ${dryRun ? 'DRY RUN' : 'APPLY'} gate=ok valid=${valid.length} needs_review=${review.length}\n`);
  for (const entry of orderedDeletes) {
    process.stdout.write(
      `[prune] ${dryRun ? 'WOULD DELETE' : 'DELETE'} class=${entry.manifest.retentionClass} createdAt=${entry.manifest.createdAt} file=${path.basename(entry.manifest.snapshotFile)}\n`,
    );
  }
  for (const item of review) {
    process.stdout.write(`[prune] NEEDS_REVIEW file=${path.basename(item.path)} reason=${item.reasons.join('; ')}\n`);
  }
  if (orderedDeletes.length === 0) process.stdout.write('[prune] tidak ada artefak yang melebihi retensi\n');

  if (dryRun) {
    logOperation(backupDir, {
      operation: 'prune',
      status: 'warning',
      detail: `dry-run would_delete=${orderedDeletes.length} needs_review=${review.length}`,
    });
    return;
  }

  let deleted = 0;
  for (const entry of orderedDeletes) {
    const cipher = artifactPath(backupDir, entry.manifest);
    deleted += Number(tryUnlink(cipher));
    deleted += Number(tryUnlink(`${cipher}.sha256`));
    deleted += Number(tryUnlink(entry.path));
  }
  logOperation(backupDir, {
    operation: 'prune',
    status: 'ok',
    detail: `deleted_files=${deleted} manifests=${orderedDeletes.length} needs_review=${review.length}`,
  });
  process.stdout.write(`[prune] DONE deleted_manifests=${orderedDeletes.length} deleted_files=${deleted}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`[prune] FAIL: ${errorText(error)}\n`);
  process.exitCode = 1;
});
