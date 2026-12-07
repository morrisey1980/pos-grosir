// tests/maintenance/service.test.ts — layanan maintenance (SystemState + audit).
// Integration test memakai DB test asli: tulis SystemState & AuditLog dalam SATU
// transaksi (auditStrictInTx), sama seperti settings.updateSettings.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/api/errors";
import { maintenanceToggleSchema } from "@/lib/api/validate";
import type { SessionUser } from "@/lib/auth/session";
import { auditDetailData } from "@/lib/services/audit";
import { db } from "@/lib/services/db";
import {
  getMaintenanceState,
  invalidateMaintenanceCache,
  setMaintenance,
} from "@/lib/services/maintenance";
import { fakeSession, realSession } from "../helpers/db";

const SINGLETON = "singleton";
const GHOST_USER_ID = "missing-maintenance-rollback-user";

/** Bersihkan state maintenance + cache in-memory antar test. */
async function clearMaintenance(): Promise<void> {
  await db.systemState.deleteMany();
  invalidateMaintenanceCache();
}

beforeEach(clearMaintenance);
afterEach(async () => {
  vi.restoreAllMocks();
  await clearMaintenance();
});

async function catchAppError(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("operasi seharusnya ditolak dengan AppError");
}

function detailOf(row: { detail: string | null }): Record<string, unknown> {
  const text = auditDetailData(row.detail);
  if (!text) throw new Error("detail audit kosong");
  return JSON.parse(text) as Record<string, unknown>;
}

function ghostOwner(): SessionUser {
  return {
    sessionId: "session-maintenance-rollback",
    userId: GHOST_USER_ID,
    username: "ghost-maintenance",
    name: "Ghost Maintenance",
    role: "OWNER",
    mustChangePassword: false,
    shiftStartedAt: new Date("2026-11-30T00:00:00.000Z"),
  };
}

describe("setMaintenance — aktivasi & audit", () => {
  it("enable: state tersimpan dan audit MAINTENANCE_ENABLED dalam transaksi", async () => {
    const owner = await realSession("OWNER");

    const result = await setMaintenance(
      { active: true, reason: "  Upgrade DB  ", detail: "Migrasi 001" },
      owner
    );
    // Non-MASTER hanya menerima `{ active }` dari service.
    expect(result).toEqual({ active: true });

    const state = await getMaintenanceState();
    expect(state.active).toBe(true);
    expect(state.reason).toBe("Upgrade DB"); // di-trim oleh service
    expect(state.detail).toBe("Migrasi 001");
    expect(state.startedBy).toBe(owner.userId);
    expect(state.startedByName).toBe(owner.name);
    expect(state.startedAt).toBeInstanceOf(Date);

    const rows = await db.auditLog.findMany({
      where: { action: "MAINTENANCE_ENABLED" },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: owner.userId,
      actorRole: "OWNER",
      action: "MAINTENANCE_ENABLED",
      entityType: "System",
      entityId: SINGLETON,
    });
    expect(detailOf(rows[0]!)).toEqual({
      before: false,
      after: true,
      reason: "Upgrade DB",
      hasDetail: true,
      startedAt: state.startedAt!.toISOString(),
    });
  });

  it("update saat aktif: MAINTENANCE_UPDATED, startedAt/oleh tidak berubah", async () => {
    const owner = await realSession("OWNER");
    await setMaintenance({ active: true, reason: "Awal", detail: "detail awal" }, owner);
    const first = await getMaintenanceState();

    await setMaintenance({ active: true, reason: "Alasan baru" }, owner);
    const second = await getMaintenanceState();

    expect(second.active).toBe(true);
    expect(second.reason).toBe("Alasan baru");
    expect(second.detail).toBeNull();
    expect(second.startedAt?.getTime()).toBe(first.startedAt?.getTime());
    expect(second.startedBy).toBe(first.startedBy);
    expect(second.startedByName).toBe(first.startedByName);

    const rows = await db.auditLog.findMany({
      where: { action: { in: ["MAINTENANCE_ENABLED", "MAINTENANCE_UPDATED"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    expect(rows.map((r) => r.action)).toEqual([
      "MAINTENANCE_ENABLED",
      "MAINTENANCE_UPDATED",
    ]);
    expect(detailOf(rows[1]!)).toEqual({
      before: true,
      after: true,
      reason: "Alasan baru",
      hasDetail: false,
      startedAt: first.startedAt!.toISOString(),
    });
  });

  it("disable: state dibersihkan dan audit MAINTENANCE_DISABLED", async () => {
    const owner = await realSession("OWNER");
    await setMaintenance({ active: true, reason: "Selesai uji" }, owner);

    const result = await setMaintenance({ active: false }, owner);
    expect(result).toEqual({ active: false });

    const state = await getMaintenanceState();
    expect(state).toMatchObject({
      active: false,
      reason: null,
      detail: null,
      startedAt: null,
      startedBy: null,
      startedByName: null,
    });

    const rows = await db.auditLog.findMany({
      where: { action: { in: ["MAINTENANCE_ENABLED", "MAINTENANCE_DISABLED"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    expect(rows.map((r) => r.action)).toEqual([
      "MAINTENANCE_ENABLED",
      "MAINTENANCE_DISABLED",
    ]);
    expect(detailOf(rows[1]!)).toEqual({
      before: true,
      after: false,
      reason: null,
      hasDetail: false,
      startedAt: null,
    });
  });
});

describe("setMaintenance — validasi reason", () => {
  it("reason wajib saat enable (service menolak VALIDATION_ERROR + fields.reason)", async () => {
    const owner = await realSession("OWNER");

    for (const input of [{ active: true }, { active: true, reason: "   " }]) {
      const err = await catchAppError(() => setMaintenance(input, owner));
      expect(err).toMatchObject({
        code: "VALIDATION_ERROR",
        status: 400,
        fields: { reason: "Alasan wajib diisi" },
      });
    }

    expect(await db.systemState.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
  });

  it("maintenanceToggleSchema menolak enable tanpa reason, menerima disable", () => {
    expect(maintenanceToggleSchema.safeParse({ active: true }).success).toBe(false);

    const blank = maintenanceToggleSchema.safeParse({ active: true, reason: "   " });
    expect(blank.success).toBe(false);
    if (!blank.success) {
      expect(blank.error.issues.some((issue) => issue.path[0] === "reason")).toBe(
        true
      );
    }

    expect(maintenanceToggleSchema.safeParse({ active: false }).success).toBe(true);
    expect(
      maintenanceToggleSchema.safeParse({ active: true, reason: "Perbaikan" }).success
    ).toBe(true);
  });
});

describe("setMaintenance — idempoten & otorisasi", () => {
  it("disable saat sudah nonaktif tidak menulis apa pun (idempoten)", async () => {
    const owner = await realSession("OWNER");

    // Belum ada baris SystemState sama sekali.
    expect(await setMaintenance({ active: false }, owner)).toEqual({ active: false });
    expect(await db.systemState.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);

    // Setelah enable→disable, disable berikutnya tidak menambah audit.
    await setMaintenance({ active: true, reason: "Aktif" }, owner);
    await setMaintenance({ active: false }, owner);
    const auditAfterDisable = await db.auditLog.count();

    await setMaintenance({ active: false }, owner);
    expect(await db.auditLog.count()).toBe(auditAfterDisable);
    const row = await db.systemState.findUniqueOrThrow({ where: { id: SINGLETON } });
    expect(row.maintenanceActive).toBe(false);
  });

  it("KASIR ditolak PERMISSION_DENIED tanpa menulis state/audit", async () => {
    const kasir = fakeSession("KASIR");

    const err = await catchAppError(() =>
      setMaintenance({ active: true, reason: "coba" }, kasir)
    );
    expect(err).toMatchObject({ code: "PERMISSION_DENIED", status: 403 });
    expect(await db.systemState.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
  });
});

describe("setMaintenance — audit ikut transaksi (rollback nyata)", () => {
  it("audit gagal (actorId tidak ada) → INTERNAL dan SystemState tidak berubah", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const auditBefore = await db.auditLog.count();

    const err = await catchAppError(() =>
      setMaintenance({ active: true, reason: "rollback" }, ghostOwner())
    );

    expect(err).toMatchObject({ code: "INTERNAL", status: 500 });
    // Insert AuditLog gagal (FK actorId) → upsert SystemState di transaksi yang
    // sama ikut rollback.
    expect(await db.systemState.findUnique({ where: { id: SINGLETON } })).toBeNull();
    expect(await db.auditLog.count()).toBe(auditBefore);
  });
});
