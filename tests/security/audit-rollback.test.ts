// tests/security/audit-rollback.test.ts — OBS-01: rollback DB sungguhan saat
// auditStrictInTx() gagal menulis AuditLog di dalam withTx().
//
// TIDAK ada mock/stub db.$transaction: transaksi dijalankan PrismaSQLite asli
// (DB test file:./test.db dari tests/global-setup.ts). Kegagalan INSERT audit
// dipicu secara alami oleh FK AuditLog.actorId → User.id: session sintetis
// memakai userId yang memang tidak ada di tabel User.
//
// Ini menutup celah test lama yang menjalankan callback $transaction dengan
// db biasa, sehingga rollback tidak pernah benar-benar teruji.

import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { db } from "@/lib/services/db";
import { updateSettings, type SettingKey } from "@/lib/services/settings";
import { updateUser } from "@/lib/services/user";

const SECRET = "test-only-audit-secret-rollback-0123456789abcdef";
const GHOST_USER_ID = "missing-user-rollback-test";
const SETTING_KEY: SettingKey = "store_name";

interface SettingSnapshot {
  value: string;
  updatedBy: string | null;
}

let originalSetting: SettingSnapshot | null = null;
const createdUserIds: string[] = [];

/** OWNER secara otorisasi, tapi userId-nya sengaja tidak ada di tabel User. */
function ghostOwner(): SessionUser {
  return {
    sessionId: "session-rollback-ghost",
    userId: GHOST_USER_ID,
    username: "ghost-owner-rollback",
    name: "Ghost Owner",
    role: "OWNER",
    mustChangePassword: false,
    shiftStartedAt: new Date("2026-11-30T00:00:00.000Z"),
  };
}

function expectInternal(error: unknown): void {
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({ name: "AppError", code: "INTERNAL", status: 500 });
}

/** Error generik: tidak boleh membocorkan secret maupun detail kredensial. */
function expectNoSecretLeak(error: unknown): void {
  const text = [
    (error as Error).message,
    String(error),
    JSON.stringify(error),
  ]
    .join("\n")
    .toLowerCase();
  expect(text).not.toContain(SECRET.toLowerCase());
  for (const needle of [
    "audit_secret",
    "session_secret",
    "passwordhash",
    "password",
    "token",
  ]) {
    expect(text).not.toContain(needle);
  }
}

beforeEach(async () => {
  // Jalur seal aktif: auditStrictInTx() benar-benar membaca prevHash lalu INSERT.
  vi.stubEnv("AUDIT_SECRET", SECRET);
  const row = await db.setting.findUnique({ where: { key: SETTING_KEY } });
  originalSetting = row ? { value: row.value, updatedBy: row.updatedBy } : null;
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();

  // Pulihkan master data yang disentuh test (seed tidak di-reset per test).
  if (originalSetting) {
    await db.setting.update({ where: { key: SETTING_KEY }, data: originalSetting });
  } else {
    await db.setting.deleteMany({ where: { key: SETTING_KEY } });
  }
  originalSetting = null;

  const ids = createdUserIds.splice(0);
  if (ids.length) await db.user.deleteMany({ where: { id: { in: ids } } });
});

describe("OBS-01 — rollback transaksi nyata saat audit gagal", () => {
  it("updateSettings: AppError INTERNAL, nilai Setting lama tetap tersimpan", async () => {
    // Prasyarat FK: actorId session ini memang tidak punya baris User.
    expect(await db.user.findUnique({ where: { id: GHOST_USER_ID } })).toBeNull();

    const oldValue = `rollback-old-${randomUUID()}`;
    const newValue = `rollback-new-${randomUUID()}`;
    await db.setting.update({ where: { key: SETTING_KEY }, data: { value: oldValue } });

    // audit.ts mencatat error Prisma ke console; noise disembunyikan, spy di-restore afterEach.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const auditBefore = await db.auditLog.count();

    let caught: unknown;
    try {
      await updateSettings(
        { settings: [{ key: SETTING_KEY, value: newValue }] },
        ghostOwner()
      );
    } catch (e) {
      caught = e;
    }

    expectInternal(caught);
    expectNoSecretLeak(caught);

    const after = await db.setting.findUniqueOrThrow({
      where: { key: SETTING_KEY },
      select: { value: true },
    });
    expect(after.value).toBe(oldValue); // rollback nyata, bukan nilai baru
    expect(after.value).not.toBe(newValue);
    expect(await db.auditLog.count()).toBe(auditBefore);
  });

  it("updateUser: AppError INTERNAL, role User lama tetap tersimpan", async () => {
    expect(await db.user.findUnique({ where: { id: GHOST_USER_ID } })).toBeNull();

    const username = `rollback-user-${randomUUID()}`;
    const target = await db.user.create({
      data: {
        username,
        name: "User Rollback",
        role: "KASIR",
        passwordHash: "unused-hash-rollback-test",
        mustChangePassword: false,
      },
      select: { id: true, role: true },
    });
    createdUserIds.push(target.id);
    expect(target.role).toBe("KASIR");

    vi.spyOn(console, "error").mockImplementation(() => {});
    const auditBefore = await db.auditLog.count();

    let caught: unknown;
    try {
      await updateUser(target.id, { role: "ADMIN" }, ghostOwner());
    } catch (e) {
      caught = e;
    }

    expectInternal(caught);
    expectNoSecretLeak(caught);

    const after = await db.user.findUniqueOrThrow({
      where: { id: target.id },
      select: { role: true },
    });
    expect(after.role).toBe("KASIR"); // rollback nyata, bukan ADMIN
    expect(after.role).not.toBe("ADMIN");
    expect(await db.auditLog.count()).toBe(auditBefore);
  });
});
