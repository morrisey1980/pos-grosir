// tests/global-setup.ts — DB test terpisah dari dev.db.
// Dijalankan sekali oleh Vitest SEBELUM worker apa pun dibuat.

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const ROOT = resolve(__dirname, "..");
const TEST_DB_URL = "file:./test.db";

// Harus di-set SEBELUM PrismaClient dibuat (di sini maupun di worker).
process.env.DATABASE_URL = TEST_DB_URL;
process.env.SESSION_SECRET ??= "test-only-session-secret-0123456789abcdef";
process.env.SEED_DEMO = "0";

// Suite berjalan pada mode legacy (detail audit polos, tanpa envelope seal).
// .env dev memuat AUDIT_SECRET; hapus lalu set "" agar Prisma yang memuat ulang
// .env saat `new PrismaClient()` TIDAK mengisi kembali nilainya (dotenv hanya
// menulis key yang belum ada di process.env). Test seal tetap men-stub sendiri
// dengan vi.stubEnv("AUDIT_SECRET", ...).
delete process.env.AUDIT_SECRET;
process.env.AUDIT_SECRET = "";

function run(bin: string, args: string[]): void {
  const result = spawnSync(resolve(ROOT, "node_modules", ".bin", bin), args, {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DB_URL, SEED_DEMO: "0" },
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `[test setup] ${bin} ${args.join(" ")} gagal (exit ${result.status}):\n${result.stdout}\n${result.stderr}`
    );
  }
}

export async function setup(): Promise<void> {
  // --force-reset: tiap `npm test` mulai dari skema & data seed yang sama.
  run("prisma", ["db", "push", "--force-reset", "--skip-generate"]);
  run("tsx", ["prisma/seed.ts"]);

  // Simpan saldo awal dari seed supaya cleanup tiap test bisa mengembalikan stok
  // tanpa menghardcode angka (worker/pengujian lain tidak saling mengotori).
  const snapshot = new PrismaClient();
  try {
    const rows = await snapshot.product.findMany({ select: { id: true, stockBase: true } });
    writeFileSync(
      resolve(__dirname, ".test-baseline.json"),
      JSON.stringify(Object.fromEntries(rows.map((r) => [r.id, r.stockBase])))
    );
  } finally {
    await snapshot.$disconnect();
  }
}
