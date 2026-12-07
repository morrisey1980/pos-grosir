// lib/services/maintenance.ts — mode pemeliharaan sistem (singleton SystemState).
// Baca dengan cache in-memory TTL 2 detik agar guard() tidak menambah query DB
// di setiap request. Fail-open: DB error → dianggap nonaktif (jangan mengunci
// seluruh aplikasi karena masalah baca status).

import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has } from "@/lib/permissions";
import { db, withTx } from "./db";
import { auditStrictInTx } from "./audit";

const SINGLETON = "singleton";
const CACHE_TTL_MS = 2_000;

export interface MaintenanceState {
  active: boolean;
  reason: string | null;
  detail: string | null;
  startedAt: Date | null;
  startedBy: string | null;
  startedByName: string | null;
}

/** Status yang dikirim ke klien — detail hanya untuk MASTER. */
export interface MaintenanceStatus {
  active: boolean;
  reason?: string | null;
  detail?: string | null;
  startedAt?: string | null;
  startedBy?: string | null;
}

const INACTIVE: MaintenanceState = {
  active: false,
  reason: null,
  detail: null,
  startedAt: null,
  startedBy: null,
  startedByName: null,
};

let cache: { value: MaintenanceState; at: number } | null = null;

/** Buang cache — dipanggil setelah setMaintenance commit. */
export function invalidateMaintenanceCache(): void {
  cache = null;
}

/** Baca status maintenance (cache TTL 2s, fail-open). */
export async function getMaintenanceState(): Promise<MaintenanceState> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.value;

  try {
    const row = await db.systemState.findUnique({ where: { id: SINGLETON } });
    const value: MaintenanceState = row
      ? {
          active: row.maintenanceActive,
          reason: row.maintenanceReason,
          detail: row.maintenanceDetail,
          startedAt: row.maintenanceStartedAt,
          startedBy: row.maintenanceStartedBy,
          startedByName: row.maintenanceStartedByName,
        }
      : INACTIVE;
    cache = { value, at: now };
    return value;
  } catch (e) {
    // Fail-open: kegagalan baca tidak boleh memblokir seluruh sistem.
    console.error("[maintenance] gagal membaca status:", e);
    return INACTIVE;
  }
}

/** Status untuk respons API. Non-MASTER hanya menerima `{ active }`. */
export async function getMaintenanceStatus(
  session: SessionUser
): Promise<MaintenanceStatus> {
  const state = await getMaintenanceState();
  if (session.role !== "MASTER") return { active: state.active };
  return {
    active: state.active,
    reason: state.reason,
    detail: state.detail,
    startedAt: state.startedAt ? state.startedAt.toISOString() : null,
    startedBy: state.startedBy,
  };
}

export interface SetMaintenanceInput {
  active: boolean;
  reason?: string;
  detail?: string;
}

/**
 * Aktifkan/ubah/nonaktifkan maintenance. Tulis SystemState + audit dalam SATU
 * transaksi (pola settings.updateSettings). Kegagalan audit membatalkan update.
 */
export async function setMaintenance(
  input: SetMaintenanceInput,
  session: SessionUser
): Promise<MaintenanceStatus> {
  if (!has(session.role, "maintenance.manage")) {
    throw new AppError("PERMISSION_DENIED", "Anda tidak memiliki akses mengelola maintenance");
  }

  const reason = input.reason?.trim() || null;
  if (input.active && !reason) {
    throw new AppError("VALIDATION_ERROR", "Alasan wajib diisi saat mengaktifkan maintenance", {
      fields: { reason: "Alasan wajib diisi" },
    });
  }

  // Baca kondisi terkini dari DB (bukan cache) untuk menghitung diff audit.
  const before = await db.systemState.findUnique({ where: { id: SINGLETON } });
  const wasActive = before?.maintenanceActive ?? false;

  // Idempoten: menonaktifkan saat sudah nonaktif → tidak ada perubahan.
  if (!input.active && !wasActive) {
    invalidateMaintenanceCache();
    return getMaintenanceStatus(session);
  }

  const now = new Date();
  const startedAt = input.active ? (wasActive ? before?.maintenanceStartedAt ?? now : now) : null;
  const startedBy = input.active ? (wasActive ? before?.maintenanceStartedBy ?? session.userId : session.userId) : null;
  const startedByName = input.active
    ? wasActive
      ? before?.maintenanceStartedByName ?? session.name
      : session.name
    : null;

  const action = input.active
    ? wasActive
      ? "MAINTENANCE_UPDATED"
      : "MAINTENANCE_ENABLED"
    : "MAINTENANCE_DISABLED";

  await withTx(async (tx) => {
    await tx.systemState.upsert({
      where: { id: SINGLETON },
      create: {
        id: SINGLETON,
        maintenanceActive: input.active,
        maintenanceReason: input.active ? reason : null,
        maintenanceDetail: input.active ? input.detail ?? null : null,
        maintenanceStartedAt: startedAt,
        maintenanceStartedBy: startedBy,
        maintenanceStartedByName: startedByName,
        updatedBy: session.userId,
      },
      update: {
        maintenanceActive: input.active,
        maintenanceReason: input.active ? reason : null,
        maintenanceDetail: input.active ? input.detail ?? null : null,
        maintenanceStartedAt: startedAt,
        maintenanceStartedBy: startedBy,
        maintenanceStartedByName: startedByName,
        updatedBy: session.userId,
      },
    });

    await auditStrictInTx(tx, {
      actor: session,
      action,
      entityType: "System",
      entityId: SINGLETON,
      detail: {
        before: wasActive,
        after: input.active,
        reason,
        hasDetail: Boolean(input.active && input.detail),
        startedAt: startedAt ? startedAt.toISOString() : null,
      },
    });
  });

  invalidateMaintenanceCache();
  return getMaintenanceStatus(session);
}
