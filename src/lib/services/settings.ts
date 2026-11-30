// lib/services/settings.ts (M13) — pengaturan toko. GET semua role, update OWNER.
// Key dibatasi whitelist (sama dengan settingsPatchSchema) — tidak ada key rahasia.

import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has } from "@/lib/permissions";
import { db, withTx } from "./db";
import { auditStrictInTx } from "./audit";

export const SETTING_KEYS = [
  "store_name",
  "store_address",
  "receipt_header",
  "global_discount",
  "thermal_width",
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

export interface SettingItem {
  key: SettingKey;
  value: string;
  updatedAt: string | null;
}

export interface SettingsResult {
  items: SettingItem[];
  values: Record<SettingKey, string>;
}

const DEFAULTS: Record<SettingKey, string> = {
  store_name: "POS Grosir",
  store_address: "",
  receipt_header: "POS GROSIR",
  global_discount: "0",
  thermal_width: "58",
};

function assertManage(session: SessionUser): void {
  if (!has(session.role, "settings.manage")) {
    throw new AppError("PERMISSION_DENIED", "Pengaturan hanya dapat diubah Owner");
  }
}

/**_callback GET /api/settings — selalu mengembalikan semua key dengan nilai default. */
export async function getSettings(): Promise<SettingsResult> {
  const rows = await db.setting.findMany({
    where: { key: { in: [...SETTING_KEYS] } },
    select: { key: true, value: true, updatedAt: true },
  });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const values = { ...DEFAULTS };
  const items: SettingItem[] = SETTING_KEYS.map((key) => {
    const row = byKey.get(key);
    if (row) values[key] = row.value;
    return {
      key,
      value: row?.value ?? DEFAULTS[key],
      updatedAt: row ? row.updatedAt.toISOString() : null,
    };
  });
  return { items, values };
}

/** Update sebagian key secara atomik + AuditLog SETTINGS_CHANGED (before/after). */
export async function updateSettings(
  input: { settings: { key: SettingKey; value: string }[] },
  session: SessionUser
): Promise<SettingsResult> {
  assertManage(session);
  const before = await getSettings();
  const changes = input.settings.map((s) => ({
    key: s.key,
    before: before.values[s.key],
    after: s.value,
  }));

  await withTx(async (tx) => {
    for (const entry of input.settings) {
      if (!(SETTING_KEYS as readonly string[]).includes(entry.key)) {
        throw new AppError("VALIDATION_ERROR", `Key ${entry.key} tidak dikenal`, {
          fields: { key: "key tidak dikenal" },
        });
      }
      await tx.setting.upsert({
        where: { key: entry.key },
        create: { key: entry.key, value: entry.value, updatedBy: session.userId },
        update: { value: entry.value, updatedBy: session.userId },
      });
    }
    // OBS-01: audit ikut transaksi yang sama dengan upsert. Insert audit gagal
    // → AppError(INTERNAL) → withTx rollback semua perubahan settings.
    await auditStrictInTx(tx, {
      actor: session,
      action: "SETTINGS_CHANGED",
      entityType: "Setting",
      detail: { changes },
    });
  });

  return await getSettings();
}
