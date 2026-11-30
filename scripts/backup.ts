#!/usr/bin/env -S npx tsx
/**
 * Snapshot SQLite (node:sqlite VACUUM INTO) -> integrity -> gzip -> age.
 * Plaintext .db/.gz HANYA berada di .tmp dan dihapus sebelum artefak final
 * dipublikasikan. Direktori kelas retensi hanya berisi ciphertext .db.gz.age.
 */
import { chmodSync, existsSync, lstatSync, readlinkSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertSafePath,
  atomicRename,
  atomicSymlink,
  atomicWriteFile,
  atomicWriteJson,
  ensurePrivateDir,
  FILE_MODE,
  fsyncFile,
  loadConfig,
  localTimeStamp,
  nowIsoWithTz,
  parseBackupType,
  readPackageVersion,
  schemaHashAndMigrations,
  sha256File,
  shortRecipient,
} from './lib/backup-config';
import {
  ageEncrypt,
  assertAgeTool,
  assertGzipValid,
  assertOffsiteTools,
  cloudObjectName,
  gzipFile,
  rcloneReadbackSha256,
  rcloneUpload,
  type EncryptionPlan,
} from './lib/artifacts';
import { boolFlag, copyPrivateFile, errorText, parseCliArgs, removeIfExists, stringFlag, sweepStaleTmp } from './lib/cli';
import { classDir, manifestPath, namesFor, type BackupManifest, type OffsiteInfo } from './lib/manifest';
import { logOperation, recordFailure, recordSuccess } from './lib/state';
import { inspectDatabase, vacuumInto } from './lib/sqlite-snapshot';

const FLAG_SPEC = {
  type: 'string',
  'dry-run': 'boolean',
  'local-only': 'boolean',
  'db-path': 'string',
  'backup-dir': 'string',
} as const;

const USAGE = `Usage: tsx scripts/backup.ts [--type hourly|daily|weekly|monthly]
  [--dry-run] [--local-only] [--db-path <path>] [--backup-dir <path>]
`;

function sizeOf(filePath: string): number {
  return existsSync(filePath) ? statSync(filePath).size : 0;
}

/** Symlink plaintext dari versi lama tidak boleh ikut dipublikasikan. */
function removeLegacySymlink(linkPath: string): void {
  try {
    if (lstatSync(linkPath).isSymbolicLink()) removeIfExists(linkPath);
  } catch {
    /* tidak ada / bukan symlink: biarkan */
  }
}

async function main(): Promise<void> {
  const flags = parseCliArgs(process.argv.slice(2), FLAG_SPEC);
  if (flags.help) {
    process.stdout.write(USAGE);
    return;
  }
  const backupType = parseBackupType(stringFlag(flags, 'type'));
  const config = loadConfig({
    backupType,
    backupDir: stringFlag(flags, 'backup-dir'),
    dbPath: stringFlag(flags, 'db-path'),
  });
  if (!existsSync(config.dbPath)) throw new Error(`DB sumber tidak ditemukan: ${config.dbPath}`);

  const localOnly = boolFlag(flags, 'local-only');
  const dryRun = boolFlag(flags, 'dry-run');
  const offsiteMode = !localOnly && config.offsiteRequired;
  const time = localTimeStamp(new Date(), config.timezone);
  const names = namesFor(time.stamp);
  const objectKey = `pos/${config.backupType}/${time.year}/${time.month}/${time.day}/${names.cipher}`;
  const plan: EncryptionPlan = {
    ageBin: config.ageBin,
    recipient: config.ageRecipient,
    cloudRemote: config.cloudRemote,
    rcloneBin: config.rcloneBin,
    rcloneConfig: config.rcloneConfig,
    flashdiskDir: config.flashdiskDir,
    objectKey,
  };

  const targetDir = classDir(config.backupDir, config.backupType);
  const tmpDir = path.join(config.backupDir, '.tmp');
  const flashdiskTarget = config.flashdiskDir
    ? path.join(
        assertSafePath(config.flashdiskDir, 'BACKUP_FLASHDISK_DIR'),
        'pos',
        config.backupType,
        time.year,
        time.month,
        time.day,
        names.cipher,
      )
    : undefined;

  // age WAJIB untuk semua mode (termasuk --local-only): tidak ada plaintext final.
  assertAgeTool(config.ageBin);
  if (!config.ageRecipient) throw new Error('BACKUP_AGE_RECIPIENT wajib untuk enkripsi age (termasuk --local-only)');
  if (offsiteMode) assertOffsiteTools(plan); // rclone/flashdisk/remote fail-fast, sebelum snapshot

  if (dryRun) {
    process.stdout.write(
      [
        '[backup] DRY RUN — tidak ada file yang ditulis',
        `  type=${config.backupType} tz=${config.timezone} at=${time.createdAt}`,
        `  db=${config.dbPath}`,
        `  backupDir=${config.backupDir}`,
        `  temporary=${path.join(tmpDir, names.plain)}, ${path.join(tmpDir, names.gz)} (dihapus setelah enkripsi)`,
        `  published=${path.join(targetDir, names.cipher)}`,
        `  manifest=${manifestPath(config.backupDir, names.manifest)}`,
        `  mode=${localOnly ? 'LOCAL_ONLY (enkripsi age, tanpa upload)' : offsiteMode ? 'OFFSITE_REQUIRED' : 'OFFSITE_DISABLED_BY_ENV'}`,
        `  encryption=age recipient=${shortRecipient(plan.recipient)}`,
        `  cloud=${offsiteMode && plan.cloudRemote ? cloudObjectName(plan.cloudRemote, objectKey) : '-'}`,
        `  flashdisk=${offsiteMode ? flashdiskTarget ?? '-' : '-'}`,
        '',
      ].join('\n'),
    );
    return;
  }

  // Best effort: jangan pernah gagalkan job utama karena kegagalan sweeper.
  try {
    sweepStaleTmp(config.backupDir);
  } catch {
    /* abaikan */
  }

  ensurePrivateDir(tmpDir);
  ensurePrivateDir(targetDir);
  ensurePrivateDir(path.join(config.backupDir, 'manifests'));
  ensurePrivateDir(path.join(config.backupDir, 'logs'));
  ensurePrivateDir(path.join(config.backupDir, 'previous'));
  ensurePrivateDir(path.join(config.backupDir, 'restore-tmp'));

  const tmpPlain = path.join(tmpDir, names.plain);
  const tmpGz = path.join(tmpDir, names.gz);
  const tmpCipher = path.join(tmpDir, names.cipher);
  const finalCipher = path.join(targetDir, names.cipher);

  let plaintextSha256 = '';
  let gzipSha256 = '';
  let plaintextSize = 0;
  let gzipSize = 0;
  let ciphertextSha256 = '';
  let inspection: ReturnType<typeof inspectDatabase> | undefined;
  let offsiteUploaded = false;
  let cloudSha256: string | undefined;
  let offsiteError: unknown = null;
  let offsiteFailureReason: string | undefined;
  let cipherPublished = false;

  try {
    try {
      // 1) Snapshot konsisten via node:sqlite VACUUM INTO di tmp (filesystem sama).
      vacuumInto(config.dbPath, tmpPlain);
      chmodSync(tmpPlain, FILE_MODE);
      fsyncFile(tmpPlain);

      // 2) Integritas + row count sebelum artefak dipublikasikan.
      inspection = inspectDatabase(tmpPlain);
      if (inspection.integrityCheck !== 'ok') throw new Error(`integrity_check gagal: ${inspection.integrityCheck}`);
      plaintextSha256 = await sha256File(tmpPlain);
      plaintextSize = sizeOf(tmpPlain);

      // Snapshot minimum: DB valid tapi kosong tidak boleh dipublish.
      const counts = inspection.rowCounts;
      if (plaintextSize < 2048 || (counts.Product === 0 && counts.Sale === 0 && counts.Customer === 0)) {
        throw new Error(
          `Snapshot ditolak: ukuran plaintext ${plaintextSize} byte di bawah minimum 2048 byte atau ` +
            `rowCounts tabel kunci kosong (Product=${counts.Product}, Sale=${counts.Sale}, Customer=${counts.Customer})`,
        );
      }

      // 3) gzip wajib agar nama .db.gz.age konsisten dengan plan.
      await gzipFile(tmpPlain, tmpGz);
      await assertGzipValid(tmpGz);
      gzipSha256 = await sha256File(tmpGz);
      gzipSize = sizeOf(tmpGz);

      // 4) Enkripsi SEBELUM publikasi/disk final.
      ageEncrypt(plan.ageBin, plan.recipient as string, tmpGz, tmpCipher);
      // Guard juga berlaku untuk ciphertext: artefak terenkripsi yang terlalu
      // kecil menandakan snapshot kosong/terpotong. Lempar di sini (sebelum
      // publikasi) agar catch/finally mencatat failure dan membuang tmp.
      const ciphertextSize = sizeOf(tmpCipher);
      if (ciphertextSize < 2048) {
        throw new Error(`Ciphertext age ditolak: ukuran ${ciphertextSize} byte di bawah minimum 2048 byte`);
      }
      ciphertextSha256 = await sha256File(tmpCipher);
      chmodSync(tmpCipher, FILE_MODE);
      fsyncFile(tmpCipher);
    } finally {
      // Plaintext tidak pernah ditinggal, walau integrity/enkripsi gagal.
      removeIfExists(tmpPlain);
      removeIfExists(tmpGz);
    }

    // 5) Baru publikasikan ciphertext + sidecar secara atomik.
    atomicRename(tmpCipher, finalCipher);
    cipherPublished = true;
    atomicWriteFile(`${finalCipher}.sha256`, `${ciphertextSha256}  ${path.basename(finalCipher)}\n`, FILE_MODE);

    // 6) Offsite hanya menyalin ciphertext.
    if (offsiteMode) {
      try {
        if (!plan.recipient || !plan.cloudRemote || !flashdiskTarget) {
          throw new Error('Konfigurasi offsite tidak lengkap saat eksekusi');
        }
        copyPrivateFile(finalCipher, flashdiskTarget, true);
        if ((await sha256File(flashdiskTarget)) !== ciphertextSha256) {
          throw new Error('hash salinan flashdisk tidak cocok dengan ciphertext lokal');
        }
        rcloneUpload(plan.rcloneBin, finalCipher, plan.cloudRemote, objectKey, plan.rcloneConfig);
        // Readback wajib: upload sukses belum cukup bila cloud berisi byte lain.
        cloudSha256 = await rcloneReadbackSha256(
          plan.rcloneBin,
          plan.cloudRemote,
          objectKey,
          ciphertextSha256,
          sizeOf(finalCipher),
          plan.rcloneConfig,
        );
        offsiteUploaded = true;
      } catch (error) {
        offsiteError = error;
        offsiteFailureReason = errorText(error, [plan.recipient, plan.cloudRemote]);
      }
    }
  } catch (error) {
    const at = nowIsoWithTz(new Date(), config.timezone);
    const reason = errorText(error, [plan.recipient]);
    recordFailure(config.backupDir, at, reason);
    logOperation(config.backupDir, {
      operation: 'backup',
      type: config.backupType,
      file: names.cipher,
      bytes: sizeOf(finalCipher) || sizeOf(tmpCipher),
      status: 'failed',
      detail: reason,
      secrets: [plan.recipient, plan.cloudRemote],
    });
    throw error;
  } finally {
    removeIfExists(tmpPlain);
    removeIfExists(tmpGz);
    if (!cipherPublished) removeIfExists(tmpCipher);
  }

  const hasCipher = existsSync(finalCipher) && sizeOf(finalCipher) > 0;
  if (!hasCipher) throw new Error('Artefak ciphertext final tidak ditemukan');

  const offsite: OffsiteInfo = {
    provider: 'rclone',
    uploaded: offsiteUploaded,
    objectKey: offsiteUploaded ? objectKey : null,
    flashdiskPath: offsiteUploaded ? flashdiskTarget ?? null : null,
    cloudSha256: cloudSha256 ?? null,
    offsiteVerified: cloudSha256 === ciphertextSha256,
    skipped: localOnly ? 'LOCAL_ONLY' : !config.offsiteRequired ? 'OFFSITE_DISABLED' : undefined,
    failureReason: offsiteFailureReason,
  };
  const { prismaSchemaHash, migrationList } = schemaHashAndMigrations();
  const manifest: BackupManifest = {
    createdAt: time.createdAt,
    timezone: config.timezone,
    hostname: os.hostname(),
    appVersion: readPackageVersion(),
    gitCommit: null,
    dbPath: config.dbPath,
    snapshotFile: names.cipher,
    localSnapshotFile: names.plain,
    compressedFile: names.gz,
    plaintextSha256,
    gzipSha256,
    ciphertextSha256,
    sizeBytesPlaintext: plaintextSize,
    sizeBytesGzip: gzipSize,
    sizeBytesCiphertext: sizeOf(finalCipher),
    encryption: 'age',
    compression: 'gzip',
    temporaryArtifactsRemoved: true,
    integrityCheck: inspection?.integrityCheck ?? 'unknown',
    prismaSchemaHash,
    migrationList,
    rowCounts: inspection?.rowCounts ?? { Sale: 0, Product: 0, Customer: 0, AuditLog: 0 },
    backupType: config.backupType,
    retentionClass: config.backupType,
    status: offsiteError ? 'failed' : localOnly || !config.offsiteRequired ? 'warning' : 'ok',
    offsite,
  };

  const manifestFile = manifestPath(config.backupDir, names.manifest);
  atomicWriteJson(manifestFile, manifest);

  // Offsite gagal: jangan arahkan latest/previous ke snapshot yang tidak terverifikasi.
  if (offsiteError) {
    recordFailure(config.backupDir, nowIsoWithTz(new Date(), config.timezone), offsiteFailureReason ?? 'offsite gagal');
    logOperation(config.backupDir, {
      operation: 'backup',
      type: config.backupType,
      file: names.cipher,
      bytes: manifest.sizeBytesCiphertext ?? undefined,
      status: 'failed',
      detail: `offsite gagal: ${offsiteFailureReason ?? '-'}`,
      secrets: [plan.recipient, plan.cloudRemote],
    });
    process.stderr.write(`[backup] FAIL offsite: ${offsiteFailureReason ?? '-'}\n`);
    process.stderr.write(`[backup] ciphertext lokal tetap tersimpan: ${finalCipher}\n`);
    process.exitCode = 1;
    return;
  }

  // Symlink latest/previous mengarah ke ciphertext; rotasi previous dari latest lama.
  const relativeCipher = path.relative(config.backupDir, finalCipher);
  const latestLink = path.join(config.backupDir, 'latest.db.gz.age');
  const previousLink = path.join(config.backupDir, 'previous.db.gz.age');
  let previousTarget: string | null = null;
  if (existsSync(latestLink)) {
    try {
      const current = readlinkSync(latestLink);
      if (current && current !== relativeCipher) previousTarget = current;
    } catch {
      /* bukan symlink: jangan timpa diam-diam */
    }
  }
  atomicSymlink(relativeCipher, latestLink);
  if (previousTarget) atomicSymlink(previousTarget, previousLink);
  removeLegacySymlink(path.join(config.backupDir, 'latest.db'));
  removeLegacySymlink(path.join(config.backupDir, 'previous.db'));

  recordSuccess(config.backupDir, {
    at: manifest.createdAt,
    fileName: names.cipher,
    backupType: config.backupType,
    integrity: manifest.integrityCheck,
    offsite: localOnly || !config.offsiteRequired ? 'SKIPPED_LOCAL_ONLY' : 'ok',
  });
  logOperation(config.backupDir, {
    operation: 'backup',
    type: config.backupType,
    file: names.cipher,
    bytes: manifest.sizeBytesCiphertext ?? undefined,
    status: manifest.status,
    detail: `integrity=${manifest.integrityCheck} age=ok temporary_plaintext_removed=true offsite=${offsiteUploaded ? 'ok' : 'skipped'}`,
    secrets: [plan.recipient, plan.cloudRemote],
  });
  process.stdout.write(
    `[backup] ${manifest.status.toUpperCase()} ${names.cipher} (${manifest.sizeBytesCiphertext} bytes) ` +
      `integrity=${manifest.integrityCheck} offsite=${offsiteUploaded ? 'ok' : 'skipped'}\n` +
      `  manifest=${manifestFile}\n`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`[backup] FAIL: ${errorText(error)}\n`);
  process.exitCode = 1;
});
