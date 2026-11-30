/**
 * Inti verifikasi yang dipakai verify-backup.ts dan restore.ts.
 * Aturan: tidak pernah membaca plaintext dari direktori backup. Semantic
 * integrity_check/row count hanya dijalankan setelah dekripsi ciphertext age
 * ke workdir sementara, lalu workdir dibersihkan.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { ageDecrypt, assertGzipValid, gunzipFile } from './artifacts';
import { ensurePrivateDir, sha256File } from './backup-config';
import { errorText } from './cli';
import { artifactPath, validateManifestShape, type BackupManifest } from './manifest';
import { inspectDatabase, VERIFIED_TABLES } from './sqlite-snapshot';

export interface VerifyCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface VerifyResult {
  ok: boolean;
  checks: VerifyCheck[];
  manifest?: BackupManifest;
  /** DB hasil dekripsi di workdir; hanya valid selama workdir belum dibersihkan. */
  plaintextPath?: string;
  /** Diset hanya saat keepWorkDir=true dan semua pemeriksaan lulus. */
  workDir?: string;
}

export interface VerifyOptions {
  backupDir: string;
  manifest?: BackupManifest;
  /** Path ciphertext/manifest yang diberikan eksplisit via --file. */
  explicitFile?: string;
  decrypt?: boolean;
  identityFile?: string;
  ageBin?: string;
  keepWorkDir?: boolean;
}

function check(checks: VerifyCheck[], name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

function sameCounts(a: BackupManifest['rowCounts'], b: BackupManifest['rowCounts']): boolean {
  return VERIFIED_TABLES.every((table) => a?.[table] === b?.[table]);
}

export async function verifyBackup(options: VerifyOptions): Promise<VerifyResult> {
  const checks: VerifyCheck[] = [];
  const secrets = [options.identityFile];
  const manifest = options.manifest;
  let workDir: string | undefined;
  let succeeded = false;

  try {
    if (!manifest) throw new Error('Manifest wajib untuk verifikasi backup');
    const shapeErrors = validateManifestShape(manifest);
    check(checks, 'manifest', shapeErrors.length === 0, shapeErrors.length ? shapeErrors.join('; ') : 'struktur valid');
    if (shapeErrors.length > 0) {
      return finish({ ok: false, checks, manifest });
    }

    const tmpRoot = ensurePrivateDir(path.join(options.backupDir, '.tmp'));
    workDir = mkdtempSync(path.join(tmpRoot, 'verify-'));

    const explicit = options.explicitFile ? path.resolve(options.explicitFile) : undefined;
    if (explicit && !explicit.endsWith('.age')) {
      throw new Error('Verifikasi plaintext langsung tidak didukung; gunakan ciphertext .db.gz.age');
    }
    const cipherPath = explicit ?? artifactPath({ backupDir: options.backupDir }, manifest, manifest.snapshotFile);

    if (!existsSync(cipherPath)) {
      check(checks, 'ciphertext', false, 'file ciphertext tidak ditemukan');
      return finish({ ok: false, checks, manifest, workDir });
    }
    const size = statSync(cipherPath).size;
    if (size <= 0) {
      check(checks, 'ciphertext', false, 'ukuran ciphertext nol');
      return finish({ ok: false, checks, manifest, workDir });
    }
    const digest = await sha256File(cipherPath);
    const cipherOk = digest === manifest.ciphertextSha256 && size === manifest.sizeBytesCiphertext;
    check(checks, 'checksum ciphertext', cipherOk, cipherOk ? `sha256 cocok (${size} bytes)` : 'sha256/ukuran tidak cocok');
    if (!cipherOk) return finish({ ok: false, checks, manifest, workDir });

    // Sidecar wajib: absent = gagal, bukan dilewati.
    const sidecarPath = `${cipherPath}.sha256`;
    if (!existsSync(sidecarPath)) {
      check(
        checks,
        'sidecar sha256',
        false,
        `sidecar ${path.basename(sidecarPath)} tidak ditemukan di ${path.dirname(sidecarPath)}`,
      );
      return finish({ ok: false, checks, manifest, workDir });
    }

    let sidecarRaw: string;
    try {
      sidecarRaw = readFileSync(sidecarPath, 'utf8').trim();
    } catch (error) {
      check(checks, 'sidecar sha256', false, `sidecar gagal dibaca: ${errorText(error, secrets)}`);
      return finish({ ok: false, checks, manifest, workDir });
    }
    const fields = sidecarRaw.split(/\s+/);
    const digestField = fields[0] ?? '';
    const nameField = fields[1] ?? '';
    const expectedName = path.basename(cipherPath);
    const formatOk = fields.length === 2 && /^[0-9a-f]{64}$/.test(digestField);
    const nameOk = formatOk && nameField === expectedName;
    const hashOk = formatOk && digestField === manifest.ciphertextSha256;
    const sidecarOk = formatOk && nameOk && hashOk;
    let sidecarDetail = 'format dua kolom valid, sha256 cocok';
    if (!formatOk) sidecarDetail = 'format sidecar harus dua kolom: <sha256 64 hex>  <nama ciphertext>';
    else if (!nameOk) sidecarDetail = `nama ciphertext di sidecar tidak cocok: ${nameField}, diharapkan ${expectedName}`;
    else if (!hashOk) sidecarDetail = 'sha256 sidecar tidak cocok dengan manifest';
    check(checks, 'sidecar sha256', sidecarOk, sidecarDetail);
    if (!sidecarOk) return finish({ ok: false, checks, manifest, workDir });

    let plaintextPath: string | undefined;
    if (options.decrypt) {
      try {
        if (!options.identityFile) throw new Error('Identity file wajib untuk dekripsi (--identity / BACKUP_AGE_IDENTITY_FILE)');
        const gzOut = path.join(workDir, 'decrypted.db.gz');
        ageDecrypt(options.ageBin ?? 'age', options.identityFile, cipherPath, gzOut);
        const gzDigest = await sha256File(gzOut);
        check(checks, 'checksum gzip hasil dekripsi', gzDigest === manifest.gzipSha256, 'sha256 gzip');
        if (gzDigest !== manifest.gzipSha256) return finish({ ok: false, checks, manifest, workDir });
        await assertGzipValid(gzOut);
        check(checks, 'gzip integrity', true, 'stream gzip valid');

        const dbOut = path.join(workDir, 'decrypted.db');
        await gunzipFile(gzOut, dbOut);
        const dbDigest = await sha256File(dbOut);
        check(checks, 'checksum plaintext hasil dekripsi', dbDigest === manifest.plaintextSha256, 'sha256 plaintext');
        if (dbDigest !== manifest.plaintextSha256) return finish({ ok: false, checks, manifest, workDir });

        const inspected = inspectDatabase(dbOut);
        check(checks, 'integrityCheck DB', inspected.integrityCheck === 'ok', inspected.integrityCheck);
        check(checks, 'rowCounts', sameCounts(inspected.rowCounts, manifest.rowCounts), JSON.stringify(inspected.rowCounts));
        plaintextPath = dbOut;
      } catch (error) {
        check(checks, 'dekripsi/integritas', false, errorText(error, secrets));
      }
    } else {
      check(checks, 'integrityCheck (manifest)', manifest.integrityCheck === 'ok', 'dari manifest; tidak diinspeksi tanpa --decrypt');
      check(checks, 'rowCounts (manifest)', true, 'dari manifest; tidak diinspeksi tanpa --decrypt');
    }

    return finish({ ok: checks.every((item) => item.ok), checks, manifest, workDir, plaintextPath });
  } catch (error) {
    check(checks, 'verifikasi', false, errorText(error, secrets));
    return finish({ ok: false, checks, manifest, workDir });
  } finally {
    // keepWorkDir hanya berlaku untuk verifikasi yang benar-benar lulus.
    // Gagal/throw harus menghapus plaintext walau caller meminta workdir disimpan.
    if (workDir && (!options.keepWorkDir || !succeeded)) {
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch {
        /* best effort: jangan menutup error verifikasi yang asli */
      }
    }
  }

  function finish(result: VerifyResult): VerifyResult {
    succeeded = result.ok;
    return result;
  }
}
