// tests/backup/helpers.ts — fixture & shim deterministik untuk test alur backup.
// Semua tulisan hanya ke direktori temporary; DB dev/produksi tidak dipakai
// sebagai target tulis (hanya dibaca sebagai sumber salinan).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BackupManifest } from "../../scripts/lib/manifest";

export const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const TSX_BIN = path.join(PROJECT_ROOT, "node_modules", ".bin", "tsx");
const TEST_KEY_HEX = "ab".repeat(32); // kunci statis khusus test, bukan kunci produksi

/** Semua env backup dihapus dari proses sebelum child menerima envOverride. */
const MANAGED_ENV_KEYS = [
  "BACKUP_DIR",
  "BACKUP_DB_PATH",
  "BACKUP_TYPE",
  "BACKUP_TZ",
  "BACKUP_AGE_BIN",
  "BACKUP_AGE_RECIPIENT",
  "BACKUP_AGE_IDENTITY_FILE",
  "BACKUP_RCLONE_BIN",
  "BACKUP_CLOUD_REMOTE",
  "BACKUP_FLASHDISK_DIR",
  "BACKUP_OFFSITE_REQUIRED",
  "POS_BACKUP_TEST_CLOUD_DIR",
] as const;

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface Scenario {
  root: string;
  sourceDb: string;
  backupDir: string;
  cloudDir: string;
  flashdiskDir: string;
  binDir: string;
  identityFile: string;
  recipient: string;
}

export function runScript(script: string, args: string[], envOverride: Record<string, string>): RunResult {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of MANAGED_ENV_KEYS) delete env[key];
  Object.assign(env, envOverride);

  const result = spawnSync(TSX_BIN, [script, ...args], {
    cwd: PROJECT_ROOT,
    env,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error?.message,
  };
}

/** PATH hanya berisi shim test + system binary; tidak memakai age/rclone asli. */
export function envFor(scenario: Scenario, override: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: [scenario.binDir, "/usr/bin", "/bin"].join(path.delimiter),
    BACKUP_AGE_BIN: "age",
    BACKUP_RCLONE_BIN: "rclone",
    BACKUP_AGE_RECIPIENT: scenario.recipient,
    BACKUP_AGE_IDENTITY_FILE: scenario.identityFile,
    BACKUP_OFFSITE_REQUIRED: "1",
    BACKUP_DB_PATH: scenario.sourceDb,
    BACKUP_CLOUD_REMOTE: "pos-backup:",
    BACKUP_FLASHDISK_DIR: scenario.flashdiskDir,
    POS_BACKUP_TEST_CLOUD_DIR: scenario.cloudDir,
    ...override,
  };
}

function writeAgeShim(binDir: string, identityFile: string): void {
  const lines = [
    "#!/usr/bin/env node",
    "const fs = require('node:fs');",
    "const c = require('node:crypto');",
    "const args = process.argv.slice(2);",
    "function fail(m) { console.error('shim-age: ' + m); process.exit(1); }",
    "const flag = (f) => { const i = args.indexOf(f); return i < 0 ? undefined : args[i + 1]; };",
    "const decrypt = args.includes('-d');",
    "const identity = flag('-i') || process.env.BACKUP_AGE_IDENTITY_FILE;",
    "const out = flag('-o');",
    "const input = args[args.length - 1];",
    "if (!out || !input || args[0] !== (decrypt ? '-d' : '-r')) fail('usage tidak dikenal');",
    "if (!fs.existsSync(input)) fail('file input tidak ada');",
    "if (!identity || !fs.existsSync(identity)) fail('identity tidak ada');",
    "const key = Buffer.from(fs.readFileSync(identity, 'utf8').trim(), 'hex');",
    "if (key.length !== 32) fail('key harus 32 byte hex');",
    "if (decrypt) {",
    "  const raw = fs.readFileSync(input);",
    "  const iv = raw.subarray(0, 12), tag = raw.subarray(12, 28), enc = raw.subarray(28);",
    "  const d = c.createDecipheriv('aes-256-gcm', key, iv);",
    "  d.setAuthTag(tag);",
    "  const plain = Buffer.concat([d.update(enc), d.final()]);",
    "  fs.writeFileSync(out, plain, { mode: 0o600 });",
    "} else {",
    "  if (!flag('-r')) fail('recipient wajib');",
    "  const iv = c.randomBytes(12);",
    "  const e = c.createCipheriv('aes-256-gcm', key, iv);",
    "  const enc = Buffer.concat([e.update(fs.readFileSync(input)), e.final()]);",
    "  fs.writeFileSync(out, Buffer.concat([iv, e.getAuthTag(), enc]), { mode: 0o600 });",
    "}",
  ];
  const file = path.join(binDir, "age");
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o755 });
  chmodSync(file, 0o755);
}

function writeRcloneShim(binDir: string): void {
  const lines = [
    "#!/usr/bin/env node",
    "const fs = require('node:fs');",
    "const p = require('node:path');",
    "const crypto = require('node:crypto');",
    "const args = process.argv.slice(2);",
    "function fail(m) { console.error('shim-rclone: ' + m); process.exit(1); }",
    "const root = process.env.POS_BACKUP_TEST_CLOUD_DIR;",
    "if (!root) fail('POS_BACKUP_TEST_CLOUD_DIR belum disetel');",
    "const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');",
    "const resolve = (dst) => {",
    "  const colon = dst.indexOf(':');",
    "  const rel = (colon >= 0 ? dst.slice(colon + 1) : dst).split('/').filter(Boolean).join('/');",
    "  return p.join(root, rel);",
    "};",
    "if (args[0] === 'cat') {",
    "  if (args.length < 2) fail('usage: rclone cat dst');",
    "  const out = resolve(args[1]);",
    "  if (!fs.existsSync(out)) fail('file cloud tidak ada');",
    "  process.stdout.write(fs.readFileSync(out));",
    "} else if (args[0] === 'check') {",
    "  if (args.length < 3) fail('usage: rclone check src dst');",
    "  const out = resolve(args[2]);",
    "  if (!fs.existsSync(args[1]) || !fs.existsSync(out) || sha(args[1]) !== sha(out)) {",
    "    fail('checksum cloud tidak cocok');",
    "  }",
    "} else if (args[0] === 'copyto') {",
    "  if (args.length < 3) fail('usage: rclone copyto src dst');",
    "  const src = args[1], out = resolve(args[2]);",
    "  if (!fs.existsSync(src)) fail('file sumber tidak ada');",
    "  fs.mkdirSync(p.dirname(out), { recursive: true, mode: 0o700 });",
    "  fs.copyFileSync(src, out);",
    "  fs.chmodSync(out, 0o600);",
    "} else {",
    "  fail('subcommand tidak dikenal: ' + args[0]);",
    "}",
  ];
  const file = path.join(binDir, "rclone");
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o755 });
  chmodSync(file, 0o755);
}

export function createScenario(): Scenario {
  const root = mkdtempSync(path.join(os.tmpdir(), "pos-backup-test-"));
  const binDir = path.join(root, "bin");
  const backupDir = path.join(root, "backup");
  const cloudDir = path.join(root, "cloud");
  const flashdiskDir = path.join(root, "flashdisk");
  const sourceDb = path.join(root, "source.db");
  const identityFile = path.join(root, "age.key");

  for (const dir of [binDir, backupDir, cloudDir, flashdiskDir]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  copyFileSync(path.join(PROJECT_ROOT, "prisma", "dev.db"), sourceDb);
  chmodSync(sourceDb, 0o600);
  writeFileSync(identityFile, `${TEST_KEY_HEX}\n`, { mode: 0o600 });
  writeAgeShim(binDir, identityFile);
  writeRcloneShim(binDir);

  return { root, sourceDb, backupDir, cloudDir, flashdiskDir, binDir, identityFile, recipient: TEST_KEY_HEX };
}

export function removeScenario(scenario: Scenario): void {
  rmSync(scenario.root, { recursive: true, force: true });
}

export function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const result: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() || entry.isSymbolicLink()) result.push(full);
    }
  };
  walk(dir);
  return result.sort();
}

/** Hanya artefak backup, bukan status/log yang memang ditulis tiap eksekusi. */
export function backupArtifacts(scenario: Scenario): string[] {
  const dirs = ["hourly", "daily", "weekly", "monthly"].map((name) => path.join(scenario.backupDir, name));
  return [...listFiles(path.join(scenario.backupDir, "manifests")), ...dirs.flatMap(listFiles)].sort();
}

/** Symlink `latest.db.gz.age` bukan plaintext: hanya kembalikan file reguler. */
export function plaintextArtifacts(dirs: string[]): string[] {
  return dirs
    .flatMap(listFiles)
    .filter((file) => lstatSync(file).isFile() && /\.(db|gz)$/.test(file));
}

export function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

export function modeOf(filePath: string): number {
  return statSync(filePath).mode & 0o777;
}

export interface FakeBackupOptions {
  type: "hourly" | "daily" | "weekly" | "monthly";
  stamp: string;
  createdAt: string;
  dbPath: string;
  invalid?: boolean;
}

/** DB SQLite valid tetapi tanpa baris pada tabel kunci (untuk test snapshot minimum). */
export function createEmptyDb(filePath: string): void {
  const program = [
    "const { DatabaseSync } = require('node:sqlite');",
    "const db = new DatabaseSync(process.argv[1]);",
    // Tabel sesuai VERIFIED_TABLES agar inspectDatabase lolos, tapi semua rowCounts = 0.
    "for (const table of ['Sale', 'Product', 'Customer', 'AuditLog']) {",
    "  db.exec('CREATE TABLE \"' + table + '\" (id INTEGER PRIMARY KEY)');",
    "}",
    "db.close();",
  ].join("\n");
  const result = spawnSync(process.execPath, ["--no-warnings", "-e", program, filePath], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`gagal membuat DB kosong: ${result.stderr}`);
}

export function createFakeBackup(backupDir: string, options: FakeBackupOptions): { cipher: string; manifestFile: string } {
  const cipherName = `pos-${options.stamp}.db.gz.age`;
  const cipher = path.join(backupDir, options.type, cipherName);
  const manifestFile = path.join(backupDir, "manifests", `pos-${options.stamp}.manifest.json`);
  mkdirSync(path.dirname(cipher), { recursive: true, mode: 0o700 });
  mkdirSync(path.dirname(manifestFile), { recursive: true, mode: 0o700 });
  writeFileSync(cipher, `cipher-dummy:${options.type}:${options.stamp}\n`, { mode: 0o600 });

  const plainHash = createHash("sha256").update(`plain:${options.stamp}`).digest("hex");
  const gzipHash = createHash("sha256").update(`gzip:${options.stamp}`).digest("hex");
  const actualCipherHash = sha256File(cipher);
  // invalid: manifest DAN sidecar sama-sama salah, sehingga terdeteksi lewat jalur mana pun.
  const cipherHash = options.invalid ? "f".repeat(64) : actualCipherHash;
  const sidecarHash = options.invalid ? "0".repeat(64) : actualCipherHash;
  writeFileSync(`${cipher}.sha256`, `${sidecarHash}  ${path.basename(cipher)}\n`, { mode: 0o600 });
  const manifest = {
    createdAt: options.createdAt,
    timezone: "Asia/Jakarta",
    hostname: "test-host",
    appVersion: "0.1.0",
    gitCommit: null,
    dbPath: options.dbPath,
    snapshotFile: cipherName,
    localSnapshotFile: `pos-${options.stamp}.db`,
    compressedFile: `pos-${options.stamp}.db.gz`,
    plaintextSha256: plainHash,
    gzipSha256: gzipHash,
    ciphertextSha256: cipherHash,
    sizeBytesPlaintext: 128,
    sizeBytesGzip: 64,
    sizeBytesCiphertext: statSync(cipher).size,
    encryption: "age",
    compression: "gzip",
    temporaryArtifactsRemoved: true,
    integrityCheck: "ok",
    prismaSchemaHash: "a".repeat(64),
    migrationList: [] as string[],
    rowCounts: { Sale: 0, Product: 0, Customer: 0, AuditLog: 0 },
    backupType: options.type,
    retentionClass: options.type,
    status: "ok",
    offsite: { provider: "rclone", uploaded: true },
  } satisfies BackupManifest;

  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  return { cipher, manifestFile };
}
