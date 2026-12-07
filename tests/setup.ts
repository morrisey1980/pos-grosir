// tests/setup.ts — env DB test harus menang SEBELUM modul apa pun memuat
// src/lib/services/db.ts (PrismaClient singleton).

// Muat modul Prisma lebih dulu (efek samping: memuat .env) agar urutan
// override env di bawah deterministik.
import "@prisma/client";

process.env.DATABASE_URL = "file:./test.db";
process.env.SESSION_SECRET ??= "test-only-session-secret-0123456789abcdef";
process.env.SEED_DEMO = "0";

// @prisma/client memuat .env otomatis (termasuk AUDIT_SECRET milik dev.db).
// Hapus lalu set "" setelah modul Prisma dievaluasi. Nilai "" (key tetap ada)
// membuat `new PrismaClient()` di src/lib/services/db.ts TIDAK memuat ulang
// AUDIT_SECRET dari .env (dotenv hanya mengisi key yang belum ada), sehingga
// test tanpa vi.stubEnv("AUDIT_SECRET", ...) memakai detail audit polos —
// sama seperti baseline. Test seal tetap men-stub sendiri.
delete process.env.AUDIT_SECRET;
process.env.AUDIT_SECRET = "";

import { afterEach, beforeEach } from "vitest";

/** Cleanup deterministik: hapus data transaksional & kembalikan stok ke baseline seed. */
async function cleanup(): Promise<void> {
  const { resetMutableState } = await import("./helpers/db");
  await resetMutableState();
}

beforeEach(cleanup);
afterEach(cleanup);
