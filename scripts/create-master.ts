#!/usr/bin/env -S npx tsx
/**
 * Buat / perbarui akun MASTER secara idempoten.
 *
 *   MASTER_USERNAME=master MASTER_PASSWORD='...' npx tsx scripts/create-master.ts
 *
 * Password TIDAK pernah di-hardcode di repo. Minimal 12 karakter.
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

/** Muat .env (tsx tidak melakukannya otomatis). Env yang sudah di-set menang. */
function loadEnv(): void {
  const envPath = resolve(__dirname, "../.env");
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (!m) continue;
    const [, key, value] = m;
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnv();

const db = new PrismaClient();

const MIN_PASSWORD_LENGTH = 12;

async function main(): Promise<void> {
  const username = (process.env.MASTER_USERNAME ?? "master").trim() || "master";
  const password = process.env.MASTER_PASSWORD ?? "";
  const name = (process.env.MASTER_NAME ?? "Master").trim() || "Master";

  if (!password) {
    process.stderr.write("[create-master] MASTER_PASSWORD wajib diisi.\n");
    process.exitCode = 1;
    return;
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    process.stderr.write(
      `[create-master] MASTER_PASSWORD minimal ${MIN_PASSWORD_LENGTH} karakter.\n`
    );
    process.exitCode = 1;
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);

  const user = await db.user.upsert({
    where: { username },
    update: {
      name,
      role: "MASTER",
      isActive: true,
      mustChangePassword: true,
      passwordHash,
    },
    create: {
      username,
      name,
      role: "MASTER",
      passwordHash,
      isActive: true,
      mustChangePassword: true,
    },
  });

  process.stdout.write(
    `[create-master] akun "${user.username}" siap (role=${user.role}, mustChangePassword=${user.mustChangePassword}).\n`
  );
}

main()
  .then(async () => {
    await db.$disconnect();
  })
  .catch(async (e) => {
    console.error("[create-master] gagal:", e);
    await db.$disconnect();
    process.exit(1);
  });
