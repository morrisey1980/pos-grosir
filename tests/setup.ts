// tests/setup.ts — env DB test harus menang SEBELUM modul apa pun memuat
// src/lib/services/db.ts (PrismaClient singleton).

process.env.DATABASE_URL = "file:./test.db";
process.env.SESSION_SECRET ??= "test-only-session-secret-0123456789abcdef";
process.env.SEED_DEMO = "0";

import { afterEach, beforeEach } from "vitest";

/** Cleanup deterministik: hapus data transaksional & kembalikan stok ke baseline seed. */
async function cleanup(): Promise<void> {
  const { resetMutableState } = await import("./helpers/db");
  await resetMutableState();
}

beforeEach(cleanup);
afterEach(cleanup);
