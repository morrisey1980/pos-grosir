#!/usr/bin/env -S npx tsx
/**
 * Healthcheck backup: exit 0 = sehat, exit 1 = insiden.
 * Read-only: tidak mengirim notifikasi eksternal, tidak mengubah status/artefak,
 * dan tidak pernah mencetak secret, recipient, identity, atau isi DB.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { assertSafePath, getEnv, loadConfig, sha256File } from './lib/backup-config';
import { rcloneReadbackSha256 } from './lib/artifacts';
import { errorText, parseCliArgs, stringFlag, toolAvailable } from './lib/cli';
import { artifactPath, findManifestForCipher, latestManifest } from './lib/manifest';
import { readStatus, safeBackupChild, statusPath, type BackupStatus } from './lib/state';

const FLAG_SPEC = {
  'backup-dir': 'string',
} as const;

const USAGE = `Usage: tsx scripts/healthcheck.ts [--backup-dir <path>]
`;

/** Root + direktori final; sengaja tidak memasukkan .tmp (staging sementara). */
const FINAL_DIRS = ['', 'hourly', 'daily', 'weekly', 'monthly', 'previous', 'manifests'] as const;
const PLAINTEXT_RE = /\.(db|gz)$/i;
const CIPHER_RE = /\.db\.gz\.age$/i;
const SIDECAR_RE = /^([a-f0-9]{64})  (\S+)\r?\n?$/;

interface CheckResult {
  failures: string[];
  details: string[];
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function checkStatus(backupDir: string, status: BackupStatus, result: CheckResult): void {
  const file = statusPath(backupDir);
  if (!existsSync(file)) {
    result.failures.push('backup-status.json tidak ditemukan');
    return;
  }

  const maxAgeHours = parsePositiveInt(process.env.BACKUP_MAX_STATUS_AGE_HOURS, 25);
  const parsedAt = status.lastSuccessAt ? Date.parse(status.lastSuccessAt) : Number.NaN;
  if (!status.lastSuccessAt || !Number.isFinite(parsedAt)) {
    result.failures.push('lastSuccessAt tidak valid');
  } else {
    const ageHours = (Date.now() - parsedAt) / (60 * 60 * 1000);
    if (ageHours > maxAgeHours) {
      result.failures.push(`lastSuccessAt terlalu lama (${ageHours.toFixed(1)} jam > ${maxAgeHours} jam)`);
    } else {
      result.details.push(`status_age=${ageHours.toFixed(1)}h/${maxAgeHours}h`);
    }
  }

  if (status.lastIntegrity !== 'ok') {
    result.failures.push(`lastIntegrity=${String(status.lastIntegrity)}`);
  } else {
    result.details.push('integrity=ok');
  }

  // SKIPPED_LOCAL_ONLY (dan status awal null) bukan kegagalan offsite.
  if (status.lastOffsiteUpload === 'failed') {
    result.failures.push('lastOffsiteUpload=failed');
  } else if (status.lastOffsiteUpload === 'SKIPPED_LOCAL_ONLY') {
    result.details.push('offsite=skipped_local_only');
  } else {
    result.details.push(`offsite=${status.lastOffsiteUpload ?? '-'}`);
  }
}

/**
 * Readback offsite live: status `ok` harus dibuktikan dengan ciphertext cloud
 * yang benar-benar sama dengan ciphertext lokal dan manifest sukses terakhir.
 * Read-only, dan semua detail sengaja berupa hash/status ringkas (tanpa secret).
 */
async function checkOffsiteReadback(backupDir: string, status: BackupStatus, result: CheckResult): Promise<void> {
  if (status.lastOffsiteUpload !== 'ok') return;

  // Utamakan manifest yang sesuai lastSuccessFile: manifest yang lebih baru
  // bisa saja berasal dari job offsite gagal yang tidak mengubah status sukses.
  const manifest =
    (status.lastSuccessFile ? findManifestForCipher(backupDir, status.lastSuccessFile) : undefined) ??
    latestManifest(backupDir)?.manifest;
  if (!manifest) {
    result.failures.push('offsite_readback=manifest_sukses_tidak_ditemukan');
    return;
  }
  if (manifest.status !== 'ok' || manifest.offsite.uploaded !== true || !manifest.offsite.objectKey) {
    result.failures.push('offsite_readback=manifest_bukan_offsite_sukses');
    return;
  }

  const expectedSha256 = manifest.ciphertextSha256;
  const expectedSize = manifest.sizeBytesCiphertext;
  if (!expectedSha256 || !/^[a-f0-9]{64}$/.test(expectedSha256) || !Number.isFinite(expectedSize) || !expectedSize || expectedSize <= 0) {
    result.failures.push('offsite_readback=hash_atau_ukuran_manifest_tidak_valid');
    return;
  }

  const cipher = artifactPath({ backupDir }, manifest, manifest.snapshotFile);
  let localCipher: string;
  try {
    localCipher = safeBackupChild(backupDir, path.relative(backupDir, cipher));
  } catch {
    result.failures.push('offsite_readback=path_cipher_di_luar_backup_dir');
    return;
  }
  if (!CIPHER_RE.test(path.basename(localCipher))) {
    result.failures.push('offsite_readback=snapshot_file_bukan_ciphertext');
    return;
  }

  let localSize = 0;
  try {
    localSize = statSync(localCipher).size;
  } catch {
    result.failures.push('offsite_readback=ciphertext_lokal_tidak_ditemukan');
    return;
  }
  if (localSize !== expectedSize) {
    result.failures.push(`offsite_readback ukuran_lokal=${localSize} ukuran_manifest=${expectedSize}`);
    return;
  }

  let localSha256: string;
  try {
    localSha256 = await sha256File(localCipher);
  } catch (error) {
    result.failures.push(`offsite_readback gagal membaca hash lokal: ${errorText(error)}`);
    return;
  }
  if (localSha256 !== expectedSha256) {
    result.failures.push(`offsite_readback sha256_lokal=${localSha256.slice(0, 12)}… tidak cocok dengan manifest`);
    return;
  }

  let config;
  try {
    config = loadConfig({ backupDir });
  } catch (error) {
    result.failures.push(`offsite_readback konfigurasi tidak valid: ${errorText(error)}`);
    return;
  }
  if (!toolAvailable(config.rcloneBin)) {
    result.failures.push(`offsite_readback gagal: binary rclone tidak tersedia (${path.basename(config.rcloneBin)})`);
    return;
  }
  if (!config.cloudRemote) {
    result.failures.push('offsite_readback gagal: remote rclone tidak dikonfigurasi');
    return;
  }
  const explicitConfig = getEnv('BACKUP_RCLONE_CONFIG')?.trim();
  if (explicitConfig && !existsSync(explicitConfig)) {
    result.failures.push('offsite_readback gagal: konfigurasi rclone tidak ditemukan');
    return;
  }

  try {
    // configPath diteruskan sama seperti backup; rcloneReadbackSha256 yang
    // menerapkan rcloneEnv() dan membandingkan hash + ukuran readback.
    const remoteSha256 = await rcloneReadbackSha256(
      config.rcloneBin,
      config.cloudRemote,
      manifest.offsite.objectKey,
      expectedSha256,
      localSize,
      config.rcloneConfig,
    );
    result.details.push(`offsite_readback=ok sha256=${remoteSha256.slice(0, 12)}… bytes=${localSize}`);
  } catch (error) {
    const reason = errorText(error, [config.cloudRemote, config.rcloneConfig, config.ageRecipient]);
    result.failures.push(`offsite_readback gagal: ${reason.slice(0, 200)}`);
  }
}

/**
 * Periksa symlink publish. `required=false` dipakai untuk previous yang memang
 * belum ada pada backup pertama.
 */
function inspectLink(
  backupDir: string,
  name: string,
  required: boolean,
  result: CheckResult,
): string | undefined {
  const linkPath = safeBackupChild(backupDir, name);
  let info;
  try {
    info = lstatSync(linkPath);
  } catch {
    if (required) result.failures.push(`symlink ${name} tidak ada`);
    return undefined;
  }
  if (!info.isSymbolicLink()) {
    result.failures.push(`${name} bukan symlink`);
    return undefined;
  }

  let rawTarget: string;
  try {
    rawTarget = readlinkSync(linkPath);
  } catch (error) {
    result.failures.push(`${name} tidak bisa dibaca: ${errorText(error)}`);
    return undefined;
  }
  if (!rawTarget) {
    result.failures.push(`target ${name} kosong`);
    return undefined;
  }

  const resolved = path.resolve(path.dirname(linkPath), rawTarget);
  try {
    safeBackupChild(backupDir, path.relative(backupDir, resolved));
  } catch {
    result.failures.push(`target ${name} di luar direktori backup`);
    return undefined;
  }
  if (!CIPHER_RE.test(path.basename(resolved))) {
    result.failures.push(`target ${name} bukan ciphertext .db.gz.age`);
    return undefined;
  }

  let real: string;
  let targetInfo;
  try {
    real = realpathSync(resolved);
    targetInfo = statSync(real);
  } catch {
    result.failures.push(`target ${name} tidak ada`);
    return undefined;
  }
  if (!targetInfo.isFile() || targetInfo.size <= 0) {
    result.failures.push(`target ${name} bukan file ciphertext yang valid`);
    return undefined;
  }
  if (!CIPHER_RE.test(path.basename(real))) {
    result.failures.push(`target ${name} mengarah ke plaintext`);
    return undefined;
  }

  result.details.push(`${name}=ok`);
  return real;
}

function finalDir(backupDir: string, relative: string): string {
  return relative === '' ? backupDir : safeBackupChild(backupDir, relative);
}

async function checkSidecar(cipher: string, result: CheckResult): Promise<void> {
  const sidecar = `${cipher}.sha256`;
  let raw: string;
  try {
    raw = readFileSync(sidecar, 'utf8');
  } catch {
    result.failures.push(`sidecar tidak ada: ${path.basename(sidecar)}`);
    return;
  }
  const match = SIDECAR_RE.exec(raw);
  if (!match?.[1] || match[2] !== path.basename(cipher)) {
    result.failures.push(`format sidecar tidak valid: ${path.basename(sidecar)}`);
    return;
  }
  try {
    if ((await sha256File(cipher)) !== match[1]) {
      result.failures.push(`sha256 sidecar tidak cocok: ${path.basename(sidecar)}`);
    }
  } catch (error) {
    result.failures.push(`sidecar tidak bisa diverifikasi: ${errorText(error)}`);
  }
}

async function checkSidecars(backupDir: string, candidates: Array<string | undefined>, result: CheckResult): Promise<void> {
  const ciphers = new Map<string, string>();
  const add = (cipher: string): void => {
    try {
      const real = realpathSync(cipher);
      if (CIPHER_RE.test(path.basename(real))) ciphers.set(real, path.basename(real));
    } catch {
      /* kandidat tidak ada: sudah dilaporkan pemeriksaan lain */
    }
  };

  for (const candidate of candidates) if (candidate) add(candidate);
  for (const relative of FINAL_DIRS) {
    const dir = finalDir(backupDir, relative);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && CIPHER_RE.test(entry.name)) add(path.join(dir, entry.name));
    }
  }

  for (const cipher of ciphers.keys()) await checkSidecar(cipher, result);
  result.details.push(`sidecars_checked=${ciphers.size}`);
}

function checkNoPlaintext(backupDir: string, result: CheckResult): void {
  const offenders: string[] = [];
  const walk = (dir: string, label: string, depth: number): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.tmp') continue; // staging milik job berjalan, bukan artefak final
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 4) walk(full, `${label}/${entry.name}`, depth + 1);
        continue;
      }
      // Symlink nama lama ke ciphertext bukan plaintext; hanya file reguler yang dihitung.
      if (entry.isFile() && PLAINTEXT_RE.test(entry.name)) offenders.push(`${label}/${entry.name}`);
    }
  };

  for (const relative of FINAL_DIRS) walk(finalDir(backupDir, relative), relative || '.', 0);
  if (offenders.length) {
    const shown = offenders.slice(0, 5).join(', ');
    result.failures.push(`plaintext di direktori backup final: ${shown}${offenders.length > 5 ? ', ...' : ''}`);
  } else {
    result.details.push('plaintext_final=0');
  }
}

async function run(backupDir: string): Promise<{ ok: boolean; line: string }> {
  const result: CheckResult = { failures: [], details: [] };
  const status = readStatus(backupDir);

  checkStatus(backupDir, status, result);
  const latest = inspectLink(backupDir, 'latest.db.gz.age', true, result);
  const previous = inspectLink(backupDir, 'previous.db.gz.age', false, result);
  const statusCipher = status.lastSuccessFile ? path.join(backupDir, path.basename(status.lastSuccessFile)) : undefined;
  await checkSidecars(backupDir, [latest, previous, statusCipher], result);
  await checkOffsiteReadback(backupDir, status, result);
  checkNoPlaintext(backupDir, result);

  const ok = result.failures.length === 0;
  const line = ok
    ? `[healthcheck] PASS ${result.details.join(' ')}\n`
    : `[healthcheck] FAIL ${result.failures.join('; ')}\n`;
  return { ok, line };
}

async function main(): Promise<void> {
  const flags = parseCliArgs(process.argv.slice(2), FLAG_SPEC);
  if (flags.help) {
    process.stdout.write(USAGE);
    return;
  }
  const backupDir = assertSafePath(stringFlag(flags, 'backup-dir') ?? getEnv('BACKUP_DIR') ?? '/var/backups/pos', 'BACKUP_DIR');
  const result = await run(backupDir);
  process.stdout.write(result.line);
  if (!result.ok) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`[healthcheck] FAIL: ${errorText(error)}\n`);
  process.exitCode = 1;
});
