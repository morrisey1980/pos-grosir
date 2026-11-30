// tests/backup/backup.test.ts — regresi alur backup/verify/restore/prune/healthcheck.
// Ditulis terhadap spesifikasi final: symlink .db.gz.age, sidecar .sha256,
// --service-stopped untuk promote, rollback ciphertext, readback cloud, dan
// healthcheck. Semua child process memakai shim age/rclone dari helpers.ts.
import { afterAll, describe, expect, it } from "vitest";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { BackupManifest } from "../../scripts/lib/manifest";
import type { BackupStatus } from "../../scripts/lib/state";
import {
  backupArtifacts,
  createEmptyDb,
  createFakeBackup,
  createScenario,
  envFor,
  listFiles,
  modeOf,
  plaintextArtifacts,
  readJson,
  removeScenario,
  runScript,
  sha256File,
  type RunResult,
  type Scenario,
} from "./helpers";

const scenarios: Scenario[] = [];

function scenario(): Scenario {
  const item = createScenario();
  scenarios.push(item);
  return item;
}

function existsLstat(filePath: string): boolean {
  try {
    lstatSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function onlyManifest(s: Scenario): { file: string; manifest: BackupManifest } {
  const files = listFiles(path.join(s.backupDir, "manifests")).filter((file) => file.endsWith(".manifest.json"));
  expect(files).toHaveLength(1);
  return { file: files[0] as string, manifest: readJson<BackupManifest>(files[0] as string) };
}

/** Hanya ciphertext aktual; symlink latest.db.gz.age/previous.db.gz.age tidak dihitung. */
function ciphersIn(s: Scenario): string[] {
  return listFiles(s.backupDir).filter((file) => file.endsWith(".db.gz.age") && lstatSync(file).isFile());
}

function localOnlyBackup(s: Scenario): RunResult {
  return runScript(
    "scripts/backup.ts",
    ["--local-only", "--type", "hourly", "--db-path", s.sourceDb, "--backup-dir", s.backupDir],
    envFor(s),
  );
}

function offsiteBackup(s: Scenario): RunResult {
  return runScript(
    "scripts/backup.ts",
    ["--type", "daily", "--db-path", s.sourceDb, "--backup-dir", s.backupDir],
    envFor(s),
  );
}

function assertSidecar(cipher: string): void {
  const sidecar = `${cipher}.sha256`;
  expect(existsSync(sidecar), `sidecar ${sidecar}`).toBe(true);
  const raw = readFileSync(sidecar, "utf8");
  const match = /^([a-f0-9]{64})  (\S+)\r?\n?$/.exec(raw);
  expect(match, `format sidecar: ${JSON.stringify(raw)}`).not.toBeNull();
  expect(match?.[1]).toBe(sha256File(cipher));
  expect(match?.[2]).toBe(path.basename(cipher));
}

function assertLatestCipherLink(s: Scenario, cipher: string): void {
  const link = path.join(s.backupDir, "latest.db.gz.age");
  expect(existsLstat(link)).toBe(true);
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(realpathSync(link)).toBe(cipher);
}

function assertNoLegacySymlinks(s: Scenario): void {
  // Spesifikasi final: tidak boleh ada latest.db / previous.db.
  expect(existsLstat(path.join(s.backupDir, "latest.db"))).toBe(false);
  expect(existsLstat(path.join(s.backupDir, "previous.db"))).toBe(false);
  expect(plaintextArtifacts([s.backupDir, s.cloudDir, s.flashdiskDir])).toEqual([]);
}

function assertNoLeftoverTemp(s: Scenario): void {
  const tmpFiles = listFiles(path.join(s.backupDir, ".tmp")).map((file) => path.basename(file));
  expect(tmpFiles.filter((name) => /^pos-.*\.(db|gz)$/.test(name))).toEqual([]);
  expect(tmpFiles.filter((name) => /^decrypted\.db(\.gz)?$/.test(name))).toEqual([]);
  const staged = listFiles(path.join(s.backupDir, "restore-tmp")).map((file) => path.basename(file));
  expect(staged.filter((name) => /^restore-.*\.db$/.test(name))).toEqual([]);
}

function writeStatusFile(s: Scenario, cipherName: string, lastSuccessAt: string): void {
  const status: BackupStatus = {
    lastSuccessAt,
    lastSuccessFile: cipherName,
    lastSuccessType: "hourly",
    lastIntegrity: "ok",
    lastOffsiteUpload: "ok",
    lastFailureAt: null,
    lastFailureReason: null,
    lastStatus: "ok",
  };
  writeFileSync(path.join(s.backupDir, "backup-status.json"), `${JSON.stringify(status, null, 2)}\n`, {
    mode: 0o600,
  });
}

function verifyWithDecrypt(s: Scenario, manifestFile: string): RunResult {
  return runScript(
    "scripts/verify-backup.ts",
    ["--decrypt", "--identity", s.identityFile, "--manifest", manifestFile, "--backup-dir", s.backupDir],
    envFor(s),
  );
}

function healthcheck(s: Scenario): RunResult {
  return runScript("scripts/healthcheck.ts", ["--backup-dir", s.backupDir], envFor(s, { BACKUP_DIR: s.backupDir }));
}

afterAll(() => {
  for (const item of scenarios) removeScenario(item);
});

describe("backup sistem (shim age/rclone, temp dir)", () => {
  it("local-only menghasilkan ciphertext + sidecar, tanpa plaintext/symlink lama", async () => {
    const s = scenario();
    const sourceBefore = sha256File(s.sourceDb);

    const run = localOnlyBackup(s);
    expect(run.status, `stdout=${run.stdout}\nstderr=${run.stderr}`).toBe(0);
    expect(run.stderr).not.toContain("[backup] FAIL");

    const ciphers = ciphersIn(s);
    expect(ciphers).toHaveLength(1);
    const cipher = ciphers[0] as string;
    expect(path.basename(cipher)).toMatch(/^pos-\d{8}-\d{6}\.db\.gz\.age$/);
    expect(readFileSync(cipher).subarray(0, 16).toString("latin1")).not.toContain("SQLite format 3");
    assertSidecar(cipher);
    expect(modeOf(cipher)).toBe(0o600);

    const { manifest } = onlyManifest(s);
    expect(manifest.backupType).toBe("hourly");
    expect(manifest.integrityCheck).toBe("ok");
    expect(manifest.temporaryArtifactsRemoved).toBe(true);
    expect(manifest.ciphertextSha256).toBe(sha256File(cipher));
    expect(manifest.sizeBytesCiphertext).toBe(statSync(cipher).size);

    assertLatestCipherLink(s, cipher);
    assertNoLegacySymlinks(s);
    assertNoLeftoverTemp(s);
    expect(listFiles(s.cloudDir)).toEqual([]);
    expect(listFiles(s.flashdiskDir)).toEqual([]);

    expect(manifest.status).toBe("warning");
    expect(manifest.offsite.skipped).toBe("LOCAL_ONLY");
    const status = readJson<BackupStatus>(path.join(s.backupDir, "backup-status.json"));
    expect(status.lastStatus).toBe("warning");
    expect(status.lastOffsiteUpload).toBe("SKIPPED_LOCAL_ONLY");
    expect(status.lastSuccessFile).toBe(path.basename(cipher));
    expect(sha256File(s.sourceDb)).toBe(sourceBefore);
  }, 120_000);

  it("verify --decrypt memakai sidecar dan restore temporer tidak menyisakan plaintext", async () => {
    const s = scenario();
    expect(localOnlyBackup(s).status).toBe(0);
    const cipher = (ciphersIn(s)[0] as string);
    assertSidecar(cipher);
    const { file: manifestFile, manifest } = onlyManifest(s);
    const sourceBefore = sha256File(s.sourceDb);

    const verify = verifyWithDecrypt(s, manifestFile);
    expect(verify.status, `stdout=${verify.stdout}\nstderr=${verify.stderr}`).toBe(0);
    expect(verify.stdout).not.toMatch(/\[verify\] FAIL/);
    for (const label of [
      "manifest:",
      "checksum ciphertext:",
      "checksum gzip hasil dekripsi:",
      "gzip integrity:",
      "checksum plaintext hasil dekripsi:",
      "integrityCheck DB: ok",
      "rowCounts:",
    ]) {
      expect(verify.stdout).toContain(label);
    }
    expect(verify.stdout).toContain("[verify] OK snapshot=");

    const restored = path.join(s.root, "restored.db");
    const restore = runScript(
      "scripts/restore.ts",
      ["--from", manifestFile, "--to", restored, "--identity", s.identityFile, "--backup-dir", s.backupDir],
      envFor(s),
    );
    expect(restore.status, `stdout=${restore.stdout}\nstderr=${restore.stderr}`).toBe(0);
    expect(existsSync(restored)).toBe(true);
    expect(statSync(restored).size).toBeGreaterThan(0);
    expect(modeOf(restored)).toBe(0o600);
    expect(sha256File(restored)).toBe(manifest.plaintextSha256);
    expect(sha256File(s.sourceDb)).toBe(sourceBefore);
    expect(restore.stdout).toContain("DB produksi tidak disentuh");
    expect(readdirSync(path.join(s.backupDir, ".tmp")).some((name) => name.startsWith("verify-"))).toBe(false);
    assertNoLegacySymlinks(s);
    assertNoLeftoverTemp(s);
  }, 120_000);

  it("offsite daily: readback cloud, hash lokal/cloud/flashdisk identik", async () => {
    const s = scenario();
    const run = offsiteBackup(s);
    expect(run.status, `stdout=${run.stdout}\nstderr=${run.stderr}`).toBe(0);

    const status = readJson<BackupStatus>(path.join(s.backupDir, "backup-status.json"));
    expect(status.lastStatus).toBe("ok");
    expect(status.lastOffsiteUpload).toBe("ok");
    const { manifest } = onlyManifest(s);
    expect(manifest.status).toBe("ok");
    expect(manifest.backupType).toBe("daily");
    expect(manifest.offsite.uploaded).toBe(true);
    expect(manifest.offsite.objectKey).toMatch(/^pos\/daily\/\d{4}\/\d{2}\/\d{2}\//);

    const local = listFiles(path.join(s.backupDir, "daily")).filter((file) => file.endsWith(".db.gz.age"));
    const cloud = listFiles(s.cloudDir).filter((file) => file.endsWith(".db.gz.age"));
    const flashdisk = listFiles(s.flashdiskDir).filter((file) => file.endsWith(".db.gz.age"));
    expect(local).toHaveLength(1);
    expect(cloud).toHaveLength(1);
    expect(flashdisk).toHaveLength(1);
    expect(path.basename(local[0] as string)).toBe(path.basename(cloud[0] as string));
    expect(path.basename(local[0] as string)).toBe(path.basename(flashdisk[0] as string));
    for (const file of [local[0] as string, cloud[0] as string, flashdisk[0] as string]) {
      expect(sha256File(file)).toBe(manifest.ciphertextSha256);
      expect(modeOf(file)).toBe(0o600);
    }
    assertSidecar(local[0] as string);
    assertLatestCipherLink(s, local[0] as string);
    assertNoLegacySymlinks(s);
    assertNoLeftoverTemp(s);
  }, 120_000);

  it("fail-fast tanpa age: tidak ada artefak, sidecar, maupun sisa tmp", async () => {
    const s = scenario();
    expect(backupArtifacts(s)).toEqual([]);
    const run = runScript(
      "scripts/backup.ts",
      ["--type", "hourly", "--db-path", s.sourceDb, "--backup-dir", s.backupDir],
      envFor(s, { PATH: "/usr/bin:/bin" }),
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("binary age tidak ditemukan");
    expect(backupArtifacts(s)).toEqual([]);
    expect(listFiles(s.cloudDir)).toEqual([]);
    expect(listFiles(s.flashdiskDir)).toEqual([]);
    assertNoLeftoverTemp(s);
    assertNoLegacySymlinks(s);
  }, 120_000);

  it("prune dry-run hanya melaporkan; apply menjaga retensi 24/14/8/12 + guard", async () => {
    const s = scenario();
    const limits = { hourly: 24, daily: 14, weekly: 8, monthly: 12 } as const;
    const created: Record<keyof typeof limits, Array<{ cipher: string; manifestFile: string; createdAt: string }>> = {
      hourly: [],
      daily: [],
      weekly: [],
      monthly: [],
    };

    for (const type of Object.keys(limits) as Array<keyof typeof limits>) {
      for (let index = 0; index <= limits[type] + 1; index += 1) {
        const stamp = `20260101-${type}-${String(index).padStart(2, "0")}`;
        const createdAt = new Date(Date.UTC(2026, 0, 1, index, 0, 0)).toISOString();
        const entry = createFakeBackup(s.backupDir, { type, stamp, createdAt, dbPath: s.sourceDb });
        created[type].push({ ...entry, createdAt });
      }
    }

    const invalid = createFakeBackup(s.backupDir, {
      type: "weekly",
      stamp: "20260101-invalid-99",
      createdAt: new Date(Date.UTC(2026, 0, 2, 0, 0, 0)).toISOString(),
      dbPath: s.sourceDb,
      invalid: true,
    });

    // Guard: status menunjuk hourly tertua (sudah di luar retensi) tapi tetap harus dipertahankan.
    const newestSuccess = created.hourly[0] as (typeof created.hourly)[number];
    writeStatusFile(s, path.basename(newestSuccess.cipher), new Date().toISOString());

    const before = backupArtifacts(s);
    const dry = runScript("scripts/prune.ts", ["--dry-run", "--backup-dir", s.backupDir], envFor(s));
    expect(dry.status, `stdout=${dry.stdout}\nstderr=${dry.stderr}`).toBe(0);
    expect(dry.stdout).toContain("[prune] DRY RUN");
    expect(dry.stdout.match(/^\[prune\] WOULD DELETE /gm)).toHaveLength(7);
    expect(dry.stdout).not.toMatch(/^\[prune\] DELETE /m);
    expect(backupArtifacts(s)).toEqual(before);

    const apply = runScript("scripts/prune.ts", ["--backup-dir", s.backupDir], envFor(s));
    expect(apply.status, `stdout=${apply.stdout}\nstderr=${apply.stderr}`).toBe(0);
    expect(apply.stdout).toContain("[prune] APPLY");
    expect(apply.stdout).toContain("DONE deleted_manifests=7");
    expect(apply.stdout).toContain(`NEEDS_REVIEW file=${path.basename(invalid.manifestFile)}`);
    expect(existsSync(invalid.manifestFile)).toBe(true);
    expect(existsSync(invalid.cipher)).toBe(true);

    expect(existsSync(newestSuccess.cipher)).toBe(true);
    expect(existsSync(newestSuccess.manifestFile)).toBe(true);
    for (const type of Object.keys(limits) as Array<keyof typeof limits>) {
      const remaining = listFiles(path.join(s.backupDir, type)).filter((file) => file.endsWith(".db.gz.age"));
      const expected = limits[type] + (type === "hourly" ? 1 : 0) + (type === "weekly" ? 1 : 0);
      expect(remaining, `kelas ${type}`).toHaveLength(expected);
      for (const entry of created[type].slice(0, 2)) {
        const kept = type === "hourly" && entry === newestSuccess;
        expect(existsSync(entry.cipher), `cipher ${entry.cipher}`).toBe(kept);
        expect(existsSync(entry.manifestFile), `manifest ${entry.manifestFile}`).toBe(kept);
      }
    }
  }, 120_000);

  it("promote ditolak tanpa --yes / --service-stopped / dengan --to lain", async () => {
    const s = scenario();
    expect(localOnlyBackup(s).status).toBe(0);
    const { file: manifestFile } = onlyManifest(s);
    const sourceBefore = sha256File(s.sourceDb);

    const noYes = runScript(
      "scripts/restore.ts",
      ["--from", manifestFile, "--promote", "--identity", s.identityFile, "--backup-dir", s.backupDir],
      envFor(s),
    );
    expect(noYes.status).toBe(1);
    expect(noYes.stderr).toMatch(/--yes|--service-stopped/);
    expect(sha256File(s.sourceDb)).toBe(sourceBefore);

    const noServiceStop = runScript(
      "scripts/restore.ts",
      ["--from", manifestFile, "--promote", "--yes", "--identity", s.identityFile, "--backup-dir", s.backupDir],
      envFor(s),
    );
    expect(noServiceStop.status).toBe(1);
    expect(noServiceStop.stderr).toContain("--service-stopped");
    expect(sha256File(s.sourceDb)).toBe(sourceBefore);

    const wrongTarget = path.join(s.root, "other.db");
    const wrong = runScript(
      "scripts/restore.ts",
      [
        "--from",
        manifestFile,
        "--promote",
        "--yes",
        "--service-stopped",
        "--to",
        wrongTarget,
        "--identity",
        s.identityFile,
        "--backup-dir",
        s.backupDir,
      ],
      envFor(s),
    );
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("--promote hanya boleh ke BACKUP_DB_PATH");
    expect(existsSync(wrongTarget)).toBe(false);
    expect(sha256File(s.sourceDb)).toBe(sourceBefore);
  }, 120_000);

  it("promote sukses: rollback berupa ciphertext dan tidak ada plaintext temporer", async () => {
    const s = scenario();
    expect(localOnlyBackup(s).status).toBe(0);
    const { file: manifestFile, manifest } = onlyManifest(s);

    const promote = runScript(
      "scripts/restore.ts",
      [
        "--from",
        manifestFile,
        "--promote",
        "--yes",
        "--service-stopped",
        "--identity",
        s.identityFile,
        "--backup-dir",
        s.backupDir,
      ],
      envFor(s),
    );
    expect(promote.status, `stdout=${promote.stdout}\nstderr=${promote.stderr}`).toBe(0);

    const rollback = listFiles(path.join(s.backupDir, "previous")).filter((file) =>
      /^pre-restore-.*\.db\.gz\.age$/.test(path.basename(file)),
    );
    expect(rollback).toHaveLength(1);
    const rollbackFile = rollback[0] as string;
    expect(readFileSync(rollbackFile).subarray(0, 16).toString("latin1")).not.toContain("SQLite format 3");
    expect(modeOf(rollbackFile)).toBe(0o600);
    expect(sha256File(s.sourceDb)).toBe(manifest.plaintextSha256);
    assertNoLegacySymlinks(s);
    assertNoLeftoverTemp(s);
  }, 120_000);

  it("healthcheck PASS dengan status segar, symlink & sidecar valid", async () => {
    const s = scenario();
    expect(localOnlyBackup(s).status).toBe(0);
    const firstCipher = ciphersIn(s)[0] as string;
    expect(offsiteBackup(s).status).toBe(0);
    const secondCipher = ciphersIn(s).find((file) => file !== firstCipher) as string;

    assertLatestCipherLink(s, secondCipher);
    const previousLink = path.join(s.backupDir, "previous.db.gz.age");
    expect(existsLstat(previousLink)).toBe(true);
    expect(lstatSync(previousLink).isSymbolicLink()).toBe(true);
    expect(realpathSync(previousLink)).toBe(firstCipher);

    const hc = healthcheck(s);
    expect(hc.status, `stdout=${hc.stdout}\nstderr=${hc.stderr}`).toBe(0);
    expect(hc.stdout + hc.stderr).not.toMatch(/\[healthcheck\] FAIL/);
  }, 120_000);

  it("healthcheck FAIL bila lastSuccessAt sudah lama", async () => {
    const s = scenario();
    expect(offsiteBackup(s).status).toBe(0);
    const cipher = (ciphersIn(s)[0] as string);
    writeStatusFile(s, path.basename(cipher), "2026-01-01T00:00:00+07:00");

    const hc = healthcheck(s);
    expect(hc.status).toBe(1);
    expect(hc.stdout + hc.stderr).toMatch(/FAIL|lastSuccessAt|25 jam|stale/i);
  }, 120_000);

  it("snapshot minimum ditolak untuk DB tanpa baris pada tabel kunci", async () => {
    const s = scenario();
    const emptyDb = path.join(s.root, "empty.db");
    createEmptyDb(emptyDb);

    const run = runScript(
      "scripts/backup.ts",
      ["--local-only", "--type", "hourly", "--db-path", emptyDb, "--backup-dir", s.backupDir],
      envFor(s),
    );
    expect(run.status).toBe(1);
    expect(run.stderr + run.stdout).toMatch(/minimum|terlalu kecil|rowCounts|tabel kunci|kosong/i);
    expect(ciphersIn(s)).toEqual([]);
    expect(onlyManifestCount(s)).toBe(0);
    assertNoLeftoverTemp(s);
  }, 120_000);

  it("verify gagal bila sidecar ciphertext tidak cocok", async () => {
    const s = scenario();
    expect(localOnlyBackup(s).status).toBe(0);
    const cipher = (ciphersIn(s)[0] as string);
    const { file: manifestFile } = onlyManifest(s);
    writeFileSync(`${cipher}.sha256`, `${"0".repeat(64)}  ${path.basename(cipher)}\n`, { mode: 0o600 });

    const verify = verifyWithDecrypt(s, manifestFile);
    expect(verify.status).toBe(1);
    expect(verify.stdout + verify.stderr).toMatch(/FAIL|checksum|sidecar/i);
    assertNoLeftoverTemp(s);
  }, 120_000);

  it("restore gagal dengan identity salah tidak menyisakan workdir dekripsi", async () => {
    const s = scenario();
    expect(localOnlyBackup(s).status).toBe(0);
    const { file: manifestFile } = onlyManifest(s);
    const wrongIdentity = path.join(s.root, "wrong.key");
    writeFileSync(wrongIdentity, `${"cd".repeat(32)}\n`, { mode: 0o600 });
    const sourceBefore = sha256File(s.sourceDb);

    const restore = runScript(
      "scripts/restore.ts",
      [
        "--from",
        manifestFile,
        "--to",
        path.join(s.root, "never.db"),
        "--identity",
        wrongIdentity,
        "--backup-dir",
        s.backupDir,
      ],
      envFor(s),
    );
    expect(restore.status).toBe(1);
    expect(existsSync(path.join(s.root, "never.db"))).toBe(false);
    expect(sha256File(s.sourceDb)).toBe(sourceBefore);
    expect(listFiles(path.join(s.backupDir, ".tmp")).map((file) => path.basename(file))).not.toContain("decrypted.db");
    assertNoLeftoverTemp(s);
  }, 120_000);

  it("prune ditolak bila lastSuccessAt lebih tua dari 25 jam", async () => {
    const s = scenario();
    const entry = createFakeBackup(s.backupDir, {
      type: "hourly",
      stamp: "20260101-hourly-00",
      createdAt: new Date().toISOString(),
      dbPath: s.sourceDb,
    });
    writeStatusFile(s, path.basename(entry.cipher), new Date().toISOString());
    const before = backupArtifacts(s);

    writeStatusFile(s, path.basename(entry.cipher), "2026-01-01T00:00:00+07:00");
    const run = runScript("scripts/prune.ts", ["--backup-dir", s.backupDir], envFor(s));
    expect(run.status).toBe(1);
    expect(run.stderr + run.stdout).toMatch(/ditolak|lastSuccessAt|25 jam|stale/i);
    expect(backupArtifacts(s)).toEqual(before);
  }, 120_000);
});

function onlyManifestCount(s: Scenario): number {
  return listFiles(path.join(s.backupDir, "manifests")).filter((file) => file.endsWith(".manifest.json")).length;
}
