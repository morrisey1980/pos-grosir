#!/usr/bin/env -S npx tsx
/**
 * Restore aman: selalu dekripsi ciphertext age ke workdir sementara,
 * verifikasi, lalu salin ke DB yang diminta. Promosi ke DB produksi hanya
 * dengan --promote --yes --service-stopped, setelah pre-restore backup
 * dibuat sebagai ciphertext (bukan plaintext).
 */
import { chmodSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { ageEncrypt, assertAgeTool, gzipFile } from './lib/artifacts';
import {
  assertSafePath,
  atomicRename,
  atomicWriteFile,
  ensurePrivateDir,
  FILE_MODE,
  fsyncDir,
  fsyncFile,
  getRuntimeEnv,
  loadConfig,
  localTimeStamp,
  sha256File,
} from './lib/backup-config';
import {
  atomicReplaceFile,
  boolFlag,
  copyPrivateFile,
  errorText,
  parseCliArgs,
  removeIfExists,
  stringFlag,
  sweepStaleTmp,
} from './lib/cli';
import { findManifestForCipher, latestManifest, loadManifest, type BackupManifest } from './lib/manifest';
import { logOperation } from './lib/state';
import { vacuumInto } from './lib/sqlite-snapshot';
import { verifyBackup, type VerifyResult } from './lib/verify';

const FLAG_SPEC = {
  from: 'string',
  to: 'string',
  promote: 'boolean',
  yes: 'boolean',
  'service-stopped': 'boolean',
  identity: 'string',
  'backup-dir': 'string',
} as const;

const USAGE = `Usage: tsx scripts/restore.ts [--from <manifest|ciphertext.age>] [--to <path>]
   [--promote --yes --service-stopped] [--identity <path>] [--backup-dir <path>]
Identity juga bisa lewat BACKUP_AGE_IDENTITY_FILE (env proses, tidak dicetak).
Tanpa --promote, --to wajib dan restore hanya menulis DB tersebut (produksi tidak disentuh).
--promote wajib disertai --yes DAN --service-stopped; rollback dibuat sebagai
previous/pre-restore-<stamp>.db.gz.age.
`;

let activeIdentity: string | undefined;

function sizeOf(filePath: string): number {
  return existsSync(filePath) ? statSync(filePath).size : 0;
}

function resolveManifest(backupDir: string, from: string | undefined): { manifest: BackupManifest; explicitFile?: string } {
  if (from) {
    const resolved = path.resolve(from);
    if (resolved.endsWith('.json')) return { manifest: loadManifest(resolved) };
    if (resolved.endsWith('.age')) {
      const manifest = findManifestForCipher(backupDir, resolved);
      if (!manifest) throw new Error(`Manifest untuk ciphertext ${path.basename(resolved)} tidak ditemukan`);
      return { manifest, explicitFile: resolved };
    }
    throw new Error('--from harus path manifest .json atau ciphertext .db.gz.age');
  }
  const latest = latestManifest(backupDir);
  if (!latest) throw new Error(`Tidak ada manifest di ${backupDir}/manifests`);
  return { manifest: latest.manifest };
}

/** Snapshot DB produk -> gzip -> age: hanya ciphertext yang boleh tinggal di previous/. */
async function createRollbackCipher(
  config: ReturnType<typeof loadConfig>,
  previousDir: string,
  unique: string,
): Promise<string> {
  if (!config.ageRecipient) {
    throw new Error('Promosi wajib BACKUP_AGE_RECIPIENT untuk membuat rollback ciphertext');
  }
  const tmpDir = ensurePrivateDir(path.join(config.backupDir, '.tmp'));
  const tmpPlain = path.join(tmpDir, `pre-restore-${unique}.db`);
  const tmpGz = path.join(tmpDir, `pre-restore-${unique}.db.gz`);
  const tmpCipher = path.join(tmpDir, `pre-restore-${unique}.db.gz.age`);
  const tmpSidecar = `${tmpCipher}.sha256`;
  const rollbackCipher = path.join(previousDir, path.basename(tmpCipher));
  const rollbackSidecar = `${rollbackCipher}.sha256`;

  try {
    vacuumInto(config.dbPath, tmpPlain);
    await gzipFile(tmpPlain, tmpGz);
    // age hanya menulis di staging; previous/ harus tetap bersih sampai
    // ciphertext + sidecar lengkap dan terverifikasi.
    ageEncrypt(config.ageBin, config.ageRecipient, tmpGz, tmpCipher);
    chmodSync(tmpCipher, FILE_MODE);
    fsyncFile(tmpCipher);
    if (sizeOf(tmpCipher) <= 0) throw new Error('Backup pre-restore berukuran nol; promosi dibatalkan');

    const digest = await sha256File(tmpCipher);
    atomicWriteFile(tmpSidecar, `${digest}  ${path.basename(rollbackCipher)}\n`);
    chmodSync(tmpSidecar, FILE_MODE);
    fsyncFile(tmpSidecar);

    try {
      atomicRename(tmpCipher, rollbackCipher);
      atomicRename(tmpSidecar, rollbackSidecar);
    } catch (error) {
      // Jangan biarkan ciphertext final tanpa sidecar bila publikasi gagal.
      removeIfExists(rollbackCipher);
      removeIfExists(rollbackSidecar);
      try {
        fsyncDir(previousDir);
      } catch {
        /* best effort */
      }
      throw error;
    }
  } finally {
    // plaintext .db/.gz maupun ciphertext/sidecar staging tidak boleh tinggal.
    removeIfExists(tmpPlain);
    removeIfExists(tmpGz);
    removeIfExists(tmpCipher);
    removeIfExists(tmpSidecar);
    try {
      fsyncDir(tmpDir);
    } catch {
      /* best effort pembersihan sementara */
    }
  }
  return rollbackCipher;
}

async function main(): Promise<void> {
  const flags = parseCliArgs(process.argv.slice(2), FLAG_SPEC);
  if (flags.help) {
    process.stdout.write(USAGE);
    return;
  }

  const config = loadConfig({ backupDir: stringFlag(flags, 'backup-dir') });
  try {
    sweepStaleTmp(config.backupDir);
  } catch {
    /* best effort: sweeper tidak boleh menggagalkan restore */
  }

  activeIdentity = stringFlag(flags, 'identity') ?? getRuntimeEnv('BACKUP_AGE_IDENTITY_FILE');
  if (!activeIdentity) {
    throw new Error('Restore wajib identity: gunakan --identity atau BACKUP_AGE_IDENTITY_FILE');
  }
  assertAgeTool(config.ageBin);

  const promote = boolFlag(flags, 'promote');
  const yes = boolFlag(flags, 'yes');
  const serviceStopped = boolFlag(flags, 'service-stopped');
  const toFlag = stringFlag(flags, 'to');
  if (promote && !yes) throw new Error('--promote wajib disertai --yes (konfirmasi eksplisit)');
  if (promote && !serviceStopped) {
    throw new Error('--promote wajib disertai --service-stopped (service harus dihentikan operator)');
  }
  if (!promote && !toFlag) throw new Error('Restore tanpa --promote wajib menyertai --to <path>');
  const toPath = toFlag ? assertSafePath(toFlag, '--to') : undefined;
  if (promote && toPath && toPath !== config.dbPath) {
    throw new Error(`--promote hanya boleh ke BACKUP_DB_PATH (${config.dbPath}); --to=${toPath} ditolak`);
  }

  const time = localTimeStamp(new Date(), config.timezone);
  const unique = `${time.stamp}-${Math.random().toString(36).slice(2, 6)}`;
  let verifyResult: VerifyResult | undefined;
  let stagedPath: string | undefined;
  let destinationCreated = false;
  let completed = false;

  try {
    ensurePrivateDir(path.join(config.backupDir, 'logs'));
    const { manifest, explicitFile } = resolveManifest(config.backupDir, stringFlag(flags, 'from'));
    const verified = await verifyBackup({
      backupDir: config.backupDir,
      manifest,
      explicitFile,
      decrypt: true,
      identityFile: activeIdentity,
      ageBin: config.ageBin,
      keepWorkDir: true,
    });
    verifyResult = verified;
    if (!verified.ok) {
      const failed = verified.checks.filter((item) => !item.ok).map((item) => item.name).join(', ');
      logOperation(config.backupDir, {
        operation: 'restore',
        type: manifest.backupType,
        file: manifest.snapshotFile,
        status: 'failed',
        detail: `verifikasi gagal: ${failed}`,
        secrets: [activeIdentity],
      });
      throw new Error(`Verifikasi backup gagal: ${failed}`);
    }
    const verifiedPlaintext = verified.plaintextPath;
    if (!verifiedPlaintext || !existsSync(verifiedPlaintext)) {
      throw new Error('Plaintext hasil dekripsi tidak tersedia untuk restore');
    }

    // Promosi men staging di direktori backup; non-promote langsung ke --to.
    if (promote) stagedPath = path.join(config.backupDir, 'restore-tmp', `restore-${unique}.db`);
    const destination = promote ? stagedPath : toPath;
    if (!destination) throw new Error('Tujuan restore tidak ditentukan');
    if (!promote && existsSync(destination)) {
      throw new Error(`--to sudah ada: ${destination}; gunakan path baru atau --promote --yes --service-stopped`);
    }
    mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    destinationCreated = true;
    copyPrivateFile(verifiedPlaintext, destination, false);
    if (sizeOf(destination) <= 0) throw new Error(`DB restore berukuran nol: ${destination}`);

    if (!promote) {
      completed = true;
      logOperation(config.backupDir, {
        operation: 'restore',
        type: manifest.backupType,
        file: path.basename(destination),
        bytes: sizeOf(destination),
        status: 'ok',
        detail: `source=${manifest.snapshotFile} decrypt=age integrity=ok rowCounts=ok (temporer, produksi tidak disentuh)`,
        secrets: [activeIdentity],
      });
      process.stdout.write(
        `[restore] OK (temporer) -> ${destination} (${sizeOf(destination)} bytes)\n` +
          `  source=${manifest.snapshotFile} integrity=ok rowCounts=ok\n` +
          '  DB produksi tidak disentuh.\n',
      );
      return;
    }

    // Promosi terkontrol: service sudah dihentikan operator (flag eksplisit).
    if (!existsSync(config.dbPath)) throw new Error(`DB produksi tidak ditemukan: ${config.dbPath}; promosi dibatalkan`);
    const previousDir = ensurePrivateDir(path.join(config.backupDir, 'previous'));
    const rollbackCipher = await createRollbackCipher(config, previousDir, unique);

    atomicReplaceFile(stagedPath as string, config.dbPath);
    stagedPath = undefined; // atomicReplaceFile sudah memindahkan/menghapus staging
    chmodSync(config.dbPath, FILE_MODE);
    fsyncFile(config.dbPath);
    if (sizeOf(config.dbPath) <= 0) throw new Error('DB hasil promosi berukuran nol');
    completed = true;

    logOperation(config.backupDir, {
      operation: 'promote',
      type: manifest.backupType,
      file: path.basename(config.dbPath),
      bytes: sizeOf(config.dbPath),
      status: 'ok',
      detail: `source=${manifest.snapshotFile} rollback=${rollbackCipher} service_stopped=confirmed`,
      secrets: [activeIdentity],
    });
    process.stdout.write(
      `[restore] PROMOTED -> ${config.dbPath} (${sizeOf(config.dbPath)} bytes)\n` +
        `  rollback=${rollbackCipher}\n`,
    );
  } finally {
    // workDir verifikasi (plaintext) selalu dibersihkan, sukses maupun gagal.
    if (verifyResult?.workDir) rmSync(verifyResult.workDir, { recursive: true, force: true });
    if (stagedPath) {
      removeIfExists(stagedPath);
      try {
        fsyncDir(path.dirname(stagedPath));
      } catch {
        /* best effort */
      }
    }
    // Hapus salinan --to yang setengah jadi; jangan pernah menyentuh DB produksi.
    if (!completed && !promote && destinationCreated && toPath) removeIfExists(toPath);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`[restore] FAIL: ${errorText(error, [activeIdentity])}\n`);
  process.exitCode = 1;
});
