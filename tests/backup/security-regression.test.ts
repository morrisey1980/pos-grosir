// tests/backup/security-regression.test.ts — regresi pasca-review security.
// Empat spesifikasi baru: sidecar wajib, sweeper .tmp 24 jam, ciphertext
// minimum 2048 byte sebelum publish, dan healthcheck memeriksa objek cloud.
// Ditulis lebih dulu terhadap spesifikasi backend; boleh gagal sementara.
import { spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { sweepStaleTmp } from "../../scripts/lib/cli";
import type { BackupManifest } from "../../scripts/lib/manifest";
import type { BackupStatus } from "../../scripts/lib/state";
import {
  createScenario,
  envFor,
  listFiles,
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

afterAll(() => {
  for (const item of scenarios) removeScenario(item);
});

function onlyManifestFile(s: Scenario): string {
  const files = listFiles(path.join(s.backupDir, "manifests")).filter((file) => file.endsWith(".manifest.json"));
  expect(files, "tepat satu manifest yang diuji").toHaveLength(1);
  return files[0] as string;
}

function ciphersIn(s: Scenario): string[] {
  return listFiles(s.backupDir).filter((file) => file.endsWith(".db.gz.age") && lstatSync(file).isFile());
}

function tmpEntries(s: Scenario): string[] {
  return readdirSync(path.join(s.backupDir, ".tmp"));
}

function localOnlyBackup(s: Scenario, dbPath = s.sourceDb): RunResult {
  return runScript(
    "scripts/backup.ts",
    ["--local-only", "--type", "hourly", "--db-path", dbPath, "--backup-dir", s.backupDir],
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

function verifyWithDecrypt(s: Scenario, manifestFile: string): RunResult {
  return runScript(
    "scripts/verify-backup.ts",
    ["--decrypt", "--identity", s.identityFile, "--manifest", manifestFile, "--backup-dir", s.backupDir],
    envFor(s),
  );
}

function restoreTo(s: Scenario, manifestFile: string, destination: string): RunResult {
  return runScript(
    "scripts/restore.ts",
    ["--from", manifestFile, "--to", destination, "--identity", s.identityFile, "--backup-dir", s.backupDir],
    envFor(s),
  );
}

function healthcheck(s: Scenario): RunResult {
  return runScript("scripts/healthcheck.ts", ["--backup-dir", s.backupDir], envFor(s, { BACKUP_DIR: s.backupDir }));
}

function output(run: RunResult): string {
  return `${run.stdout}\n${run.stderr}`;
}

/**
 * DB SQLite valid dengan baris pada semua tabel terverifikasi, plaintext jauh
 * di atas 2048 byte tetapi sangat mudah dikompresi (<2048 byte setelah gzip
 * + 28 byte overhead shim age: 12 IV + 16 auth tag).
 */
function createCompressibleDb(filePath: string): { plaintextBytes: number; gzipBytes: number } {
  const program = [
    "const { DatabaseSync } = require('node:sqlite');",
    "const db = new DatabaseSync(process.argv[1]);",
    "const tables = ['Product', 'Sale', 'Customer', 'AuditLog'];",
    "for (const t of tables) db.exec('CREATE TABLE \"' + t + '\" (id INTEGER PRIMARY KEY, value TEXT)');",
    "const stmts = tables.map((t) => db.prepare('INSERT INTO \"' + t + '\" (value) VALUES (?)'));",
    "for (let i = 0; i < 30; i += 1) {",
    "  stmts[0].run('A'.repeat(300));",
    "  stmts[1].run('B'.repeat(20));",
    "  stmts[2].run('C'.repeat(20));",
    "  stmts[3].run('D'.repeat(20));",
    "}",
    "db.close();",
  ].join("\n");
  const result = spawnSync(process.execPath, ["--no-warnings", "-e", program, filePath], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`gagal membuat DB terkompresi: ${result.stderr}`);
  const plaintext = readFileSync(filePath);
  return { plaintextBytes: plaintext.length, gzipBytes: gzipSync(plaintext).length };
}

describe("regresi security pasca-review", () => {
  it("REG-01: sidecar ciphertext yang dihapus membuat verify --decrypt gagal", () => {
    const s = scenario();
    expect(localOnlyBackup(s).status).toBe(0);
    const cipher = ciphersIn(s)[0] as string;
    const sidecar = `${cipher}.sha256`;
    expect(existsSync(sidecar), "backup harus membuat sidecar").toBe(true);
    rmSync(sidecar);
    expect(existsSync(sidecar)).toBe(false);

    const verify = verifyWithDecrypt(s, onlyManifestFile(s));
    expect(verify.status, output(verify)).toBe(1);
    expect(output(verify)).toMatch(/FAIL|sidecar/i);
    expect(tmpEntries(s).filter((name) => /^decrypted\.db(\.gz)?$/.test(name))).toEqual([]);
    expect(tmpEntries(s).filter((name) => name.startsWith("verify-"))).toEqual([]);
  }, 120_000);

  it("REG-02: sidecar ciphertext yang dihapus membuat restore gagal", () => {
    const s = scenario();
    expect(localOnlyBackup(s).status).toBe(0);
    const cipher = ciphersIn(s)[0] as string;
    rmSync(`${cipher}.sha256`);
    const manifestFile = onlyManifestFile(s);
    const sourceBefore = sha256File(s.sourceDb);
    const destination = path.join(s.root, "never-restored.db");

    const restore = restoreTo(s, manifestFile, destination);
    expect(restore.status, output(restore)).toBe(1);
    expect(output(restore)).toMatch(/FAIL|sidecar/i);
    expect(existsSync(destination)).toBe(false);
    expect(sha256File(s.sourceDb)).toBe(sourceBefore);
    expect(tmpEntries(s).filter((name) => /^decrypted\.db(\.gz)?$/.test(name))).toEqual([]);
    expect(tmpEntries(s).filter((name) => name.startsWith("verify-"))).toEqual([]);
  }, 120_000);

  it("REG-03: sweeper .tmp membuang artefak stale >24 jam tetapi menyimpan yang segar", () => {
    const s = scenario();
    const tmpDir = path.join(s.backupDir, ".tmp");
    mkdirSync(tmpDir, { recursive: true, mode: 0o700 });

    const staleNames = ["pre-restore-stale.db", "pre-restore-stale.db.gz", "restore-stale.db"];
    const freshNames = ["pre-restore-fresh.db", "pre-restore-fresh.db.gz", "restore-fresh.db"];
    const stale = staleNames.map((name) => path.join(tmpDir, name));
    const fresh = freshNames.map((name) => path.join(tmpDir, name));
    for (const file of [...stale, ...fresh]) writeFileSync(file, "placeholder", { mode: 0o600 });

    const now = Date.now();
    const oldTime = new Date(now - 25 * 60 * 60 * 1000);
    const recentTime = new Date(now - 60 * 60 * 1000);
    for (const file of stale) utimesSync(file, oldTime, oldTime);
    for (const file of fresh) utimesSync(file, recentTime, recentTime);
    expect(statSync(stale[0] as string).mtimeMs).toBeLessThan(now - 24 * 60 * 60 * 1000);

    sweepStaleTmp(s.backupDir);

    for (const file of stale) expect(existsSync(file), `stale harus dihapus: ${file}`).toBe(false);
    for (const file of fresh) expect(existsSync(file), `fresh tidak boleh dihapus: ${file}`).toBe(true);
  });

  it("REG-04: backup menolak ciphertext <2048 byte sebelum publish", () => {
    const s = scenario();
    const dbPath = path.join(s.root, "compressible.db");
    const sizes = createCompressibleDb(dbPath);
    expect(sizes.plaintextBytes, "fixture harus melewati minimum plaintext").toBeGreaterThan(2048);
    expect(sizes.gzipBytes + 28, "fixture harus menghasilkan ciphertext di bawah minimum").toBeLessThan(2048);

    const run = localOnlyBackup(s, dbPath);
    expect(run.status, output(run)).toBe(1);
    expect(output(run)).toMatch(/FAIL|ciphertext|2048|minimum|terlalu kecil/i);
    expect(ciphersIn(s), "ciphertext tidak boleh dipublikasikan").toEqual([]);
    expect(listFiles(path.join(s.backupDir, "manifests")), "manifest tidak boleh dipublikasikan").toEqual([]);
    expect(existsSync(path.join(s.backupDir, "latest.db.gz.age"))).toBe(false);
    expect(tmpEntries(s).filter((name) => /^(pos-.*\.(db|gz)|pos-.*\.db\.gz\.age)$/.test(name))).toEqual([]);
  }, 120_000);

  it("REG-05: healthcheck FAIL bila objek cloud hilang walau status masih segar", () => {
    const s = scenario();
    expect(offsiteBackup(s).status).toBe(0);
    const status = readJson<BackupStatus>(path.join(s.backupDir, "backup-status.json"));
    expect(status.lastOffsiteUpload).toBe("ok");
    const lastSuccessAt = status.lastSuccessAt;
    expect(lastSuccessAt).toBeTruthy();
    if (!lastSuccessAt) throw new Error("lastSuccessAt tidak ada");
    expect(Date.now() - Date.parse(lastSuccessAt)).toBeLessThan(25 * 60 * 60 * 1000);

    const manifest = readJson<BackupManifest>(onlyManifestFile(s));
    const objectKey = manifest.offsite.objectKey;
    expect(objectKey).toMatch(/^pos\/daily\//);
    if (!objectKey) throw new Error("manifest tidak memiliki objectKey offsite");
    const cloudFile = path.join(s.cloudDir, objectKey);
    expect(existsSync(cloudFile), "objek cloud harus ada sebelum dimanipulasi").toBe(true);
    rmSync(cloudFile);
    expect(existsSync(cloudFile)).toBe(false);

    const hc = healthcheck(s);
    expect(hc.status, output(hc)).toBe(1);
    expect(output(hc)).toMatch(/FAIL/i);
    expect(output(hc)).toMatch(/cloud|offsite|objek|sha256|checksum/i);
  }, 120_000);

  it("REG-06: healthcheck FAIL bila isi objek cloud berubah walau status masih segar", () => {
    const s = scenario();
    expect(offsiteBackup(s).status).toBe(0);
    const status = readJson<BackupStatus>(path.join(s.backupDir, "backup-status.json"));
    expect(status.lastOffsiteUpload).toBe("ok");
    const lastSuccessAt = status.lastSuccessAt;
    expect(lastSuccessAt).toBeTruthy();
    if (!lastSuccessAt) throw new Error("lastSuccessAt tidak ada");
    expect(Date.now() - Date.parse(lastSuccessAt)).toBeLessThan(25 * 60 * 60 * 1000);

    const manifest = readJson<BackupManifest>(onlyManifestFile(s));
    const objectKey = manifest.offsite.objectKey;
    expect(objectKey).toMatch(/^pos\/daily\//);
    if (!objectKey) throw new Error("manifest tidak memiliki objectKey offsite");
    const cloudFile = path.join(s.cloudDir, objectKey);
    expect(existsSync(cloudFile), "objek cloud harus ada sebelum dimanipulasi").toBe(true);
    const mutated = readFileSync(cloudFile);
    mutated[0] = mutated[0] === 0 ? 1 : 0;
    writeFileSync(cloudFile, mutated, { mode: 0o600 });
    expect(sha256File(cloudFile)).not.toBe(manifest.ciphertextSha256);

    const hc = healthcheck(s);
    expect(hc.status, output(hc)).toBe(1);
    expect(output(hc)).toMatch(/FAIL/i);
    expect(output(hc)).toMatch(/cloud|offsite|objek|sha256|checksum/i);
  }, 120_000);
});
