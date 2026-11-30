#!/usr/bin/env -S npx tsx
/** Verifikasi backup: checksum ciphertext + (opsional) dekripsi + integritas. */
import path from 'node:path';
import { assertAgeTool } from './lib/artifacts';
import { assertSafePath, getEnv, getRuntimeEnv } from './lib/backup-config';
import { boolFlag, errorText, parseCliArgs, stringFlag, sweepStaleTmp } from './lib/cli';
import { findManifestForCipher, latestManifest, loadManifest, type BackupManifest } from './lib/manifest';
import { logOperation } from './lib/state';
import { verifyBackup } from './lib/verify';

const FLAG_SPEC = {
  manifest: 'string',
  file: 'string',
  decrypt: 'boolean',
  identity: 'string',
  'backup-dir': 'string',
} as const;

const USAGE = `Usage: tsx scripts/verify-backup.ts [--manifest <path> | --file <ciphertext|manifest>]
  [--decrypt] [--identity <path>] [--backup-dir <path>]
Identity juga bisa lewat BACKUP_AGE_IDENTITY_FILE (env proses, tidak dicetak).
`;

async function main(): Promise<void> {
  const flags = parseCliArgs(process.argv.slice(2), FLAG_SPEC);
  if (flags.help) {
    process.stdout.write(USAGE);
    return;
  }
  const backupDir = assertSafePath(stringFlag(flags, 'backup-dir') ?? getEnv('BACKUP_DIR') ?? '/var/backups/pos', 'BACKUP_DIR');
  // Best effort: sweeper tidak boleh menggagalkan verifikasi. Artefak workdir
  // aktif (<24 jam) dilewati oleh sweeper.
  try {
    sweepStaleTmp(backupDir);
  } catch {
    /* abaikan */
  }
  const identityFile = stringFlag(flags, 'identity') ?? getRuntimeEnv('BACKUP_AGE_IDENTITY_FILE');
  const decrypt = boolFlag(flags, 'decrypt') || Boolean(identityFile);
  const ageBin = (getEnv('BACKUP_AGE_BIN') ?? 'age').trim() || 'age';
  if (decrypt) {
    assertAgeTool(ageBin);
    if (!identityFile) throw new Error('--decrypt membutuhkan --identity atau BACKUP_AGE_IDENTITY_FILE');
  }

  const manifestFlag = stringFlag(flags, 'manifest');
  const fileFlag = stringFlag(flags, 'file');
  let manifest: BackupManifest | undefined;
  let explicitFile: string | undefined;

  if (manifestFlag) {
    manifest = loadManifest(path.resolve(manifestFlag));
  } else if (fileFlag) {
    const resolved = path.resolve(fileFlag);
    if (resolved.endsWith('.json')) {
      manifest = loadManifest(resolved);
    } else if (resolved.endsWith('.age')) {
      explicitFile = resolved;
      manifest = findManifestForCipher(backupDir, resolved);
      if (!manifest) throw new Error(`Manifest untuk ciphertext ${path.basename(resolved)} tidak ditemukan di ${backupDir}/manifests`);
    } else {
      throw new Error('Verifikasi plaintext langsung tidak didukung; gunakan ciphertext .db.gz.age atau manifest');
    }
  } else {
    manifest = latestManifest(backupDir)?.manifest;
    if (!manifest) throw new Error(`Tidak ada manifest di ${backupDir}/manifests`);
  }

  const result = await verifyBackup({ backupDir, manifest, explicitFile, decrypt, identityFile, ageBin });
  for (const item of result.checks) {
    process.stdout.write(`[verify] ${item.ok ? 'OK  ' : 'FAIL'} ${item.name}: ${item.detail}\n`);
  }
  const status = result.ok ? (decrypt ? 'ok' : 'warning') : 'failed';
  process.stdout.write(
    `[verify] ${status.toUpperCase()} snapshot=${manifest?.snapshotFile ?? '-'}` +
      `${decrypt ? ' (dekripsi + integritas diperiksa)' : ' (checksum saja; gunakan --decrypt untuk integritas)'}\n`,
  );
  logOperation(backupDir, {
    operation: 'verify',
    type: manifest?.backupType,
    file: manifest?.snapshotFile,
    bytes: manifest?.sizeBytesCiphertext ?? undefined,
    status,
    detail: result.checks.filter((item) => !item.ok).map((item) => item.name).join(', ') || 'semua pemeriksaan lulus',
    secrets: [identityFile],
  });
  if (!result.ok) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`[verify] FAIL: ${errorText(error, [getRuntimeEnv('BACKUP_AGE_IDENTITY_FILE')])}\n`);
  process.exitCode = 1;
});
