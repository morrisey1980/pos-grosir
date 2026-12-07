"use client";

// Pengaturan toko — OWNER only (permission `settings.manage`).
// PATCH hanya mengirim key yang benar-benar diterima dari GET (whitelist server),
// sehingga tidak pernah mengirim key baru ke API.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiGet, apiPatch, errorMessage } from "@/lib/api/client";
import {
  Card,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
} from "@/components/ui/Layout";
import { Field, Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { MaintenanceControl } from "@/components/maintenance/MaintenanceControl";
import { useToast } from "@/components/ui/Toast";
import { usePermissions } from "@/hooks/usePermissions";

interface SettingEntry {
  key: string;
  value: string;
}

interface SettingsResponse {
  items?: SettingEntry[];
  settings?: SettingEntry[] | Record<string, string> | null;
  values?: Record<string, string> | null;
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
  phone?: string;
  receiptHeader?: string;
  receiptFooter?: string;
  globalDiscount?: string;
  thermalWidth?: string;
  [key: string]: unknown;
}

const SERVER_KEYS = [
  "store_name",
  "store_address",
  "receipt_header",
  "global_discount",
  "thermal_width",
] as const;

type ServerKey = (typeof SERVER_KEYS)[number];

/** Alias bentuk GET: items[], settings[], values{}, atau field camelCase. */
const KEY_ALIASES: Record<string, string> = {
  store_name: "store_name",
  storeName: "store_name",
  nama_toko: "store_name",
  store_address: "store_address",
  storeAddress: "store_address",
  alamat_toko: "store_address",
  receipt_header: "receipt_header",
  receiptHeader: "receipt_header",
  receipt_footer: "receipt_header",
  receiptFooter: "receipt_header",
  footer_struk: "receipt_header",
  global_discount: "global_discount",
  globalDiscount: "global_discount",
  diskon_global: "global_discount",
  thermal_width: "thermal_width",
  thermalWidth: "thermal_width",
  store_phone: "store_phone",
  storePhone: "store_phone",
  phone: "store_phone",
  telepon: "store_phone",
  no_telepon: "store_phone",
};

interface FieldDef {
  key: string;
  label: string;
  placeholder?: string;
  hint?: string;
  type?: "text" | "number";
}

const FIELD_DEFS: FieldDef[] = [
  { key: "store_name", label: "Nama toko", placeholder: "Nama toko grosir" },
  { key: "store_address", label: "Alamat toko", placeholder: "Alamat lengkap toko" },
  {
    key: "store_phone",
    label: "Telepon toko",
    placeholder: "Nomor telepon / WhatsApp",
    hint: "Ditampilkan bila tersedia dari server.",
  },
  {
    key: "receipt_header",
    label: "Footer struk",
    placeholder: "Teks pada bagian bawah struk",
    hint: "Kunci server: receipt_header.",
  },
  {
    key: "global_discount",
    label: "Diskon global",
    type: "number",
    placeholder: "0",
    hint: "Nilai diskon global sesuai format yang dipakai server.",
  },
  {
    key: "thermal_width",
    label: "Lebar kertas struk",
    type: "number",
    placeholder: "58",
    hint: "Dalam milimeter (mis. 58 atau 80).",
  },
];

function asString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function collectSettings(data: SettingsResponse): { values: Record<string, string>; keys: string[] } {
  const values: Record<string, string> = {};
  const keys: string[] = [];

  const add = (rawKey: string, rawValue: unknown) => {
    const value = asString(rawValue);
    if (value === null) return;
    const key = KEY_ALIASES[rawKey] ?? rawKey;
    if (!keys.includes(key)) keys.push(key);
    values[key] = value;
  };

  const addEntries = (entries: unknown) => {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as Partial<SettingEntry>;
      if (typeof row.key === "string") add(row.key, row.value);
    }
  };

  addEntries(data.items);
  if (Array.isArray(data.settings)) {
    addEntries(data.settings);
  } else if (data.settings && typeof data.settings === "object") {
    for (const [key, value] of Object.entries(data.settings)) add(key, value);
  }
  if (data.values && typeof data.values === "object") {
    for (const [key, value] of Object.entries(data.values)) add(key, value);
  }
  // Field top-level (storeName, storeAddress, ...), bila server mengirim langsung.
  for (const [key, value] of Object.entries(data)) {
    if (KEY_ALIASES[key]) add(key, value);
  }
  return { values, keys };
}

export default function SettingsPage() {
  const toast = useToast();
  const { can, isLoading: permissionsLoading } = usePermissions();
  const allowed = can("settings.manage");

  const [keys, setKeys] = useState<string[]>([]);
  const [original, setOriginal] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setLoadError("");
    setSaveError("");
    try {
      const data = await apiGet<SettingsResponse>("/api/settings");
      const collected = collectSettings(data ?? {});
      setKeys(collected.keys);
      setOriginal(collected.values);
      setDraft({ ...collected.values });
    } catch (cause) {
      const message = errorMessage(cause);
      setLoadError(message);
      setKeys([]);
      setOriginal({});
      setDraft({});
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!allowed) return;
    setSaveError("");

    // Hanya key yang ada di GET dan termasuk whitelist endpoint PATCH.
    const settings = keys
      .filter((key): key is ServerKey => (SERVER_KEYS as readonly string[]).includes(key))
      .map((key) => ({ key, value: draft[key] ?? original[key] ?? "" }));

    if (settings.length === 0) {
      const message = "Tidak ada kunci pengaturan yang dapat disimpan.";
      setSaveError(message);
      toast.error(message);
      return;
    }

    setSaving(true);
    try {
      const result = await apiPatch<SettingsResponse>("/api/settings", { settings });
      const collected = collectSettings(result ?? {});
      setKeys(collected.keys.length > 0 ? collected.keys : keys);
      setOriginal(collected.values);
      setDraft({ ...collected.values });
      toast.success("Pengaturan toko berhasil disimpan.");
      setReloadKey((n) => n + 1);
    } catch (cause) {
      const message = errorMessage(cause);
      setSaveError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const visibleFields = FIELD_DEFS.filter((field) => keys.includes(field.key));

  if (permissionsLoading) {
    return (
      <div className="p-4 sm:p-6">
        <LoadingBlock label="Memeriksa akses…" />
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="p-4 sm:p-6">
        <PageHeader title="Pengaturan" subtitle="Atur identitas toko dan pengaturan struk." />
        <Card>
          <EmptyState
            title="Akses ditolak"
            description="Anda tidak memiliki izin untuk mengelola pengaturan. Hubungi Owner jika ini keliru."
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="Pengaturan"
        subtitle="Identitas toko, struk, dan diskon global."
      />

      {loadError && <ErrorBanner message={loadError} onRetry={() => void load()} />}

      <Card>
        {loading ? (
          <LoadingBlock label="Memuat pengaturan…" />
        ) : visibleFields.length === 0 ? (
          <EmptyState
            title="Belum ada pengaturan"
            description="Server tidak mengembalikan kunci pengaturan yang dikenal."
          />
        ) : (
          <form onSubmit={save} className="space-y-4">
            {saveError && <ErrorBanner message={saveError} />}
            <div className="grid gap-4 sm:grid-cols-2">
              {visibleFields.map((field) => (
                <Field
                  key={field.key}
                  label={field.label}
                  hint={field.hint}
                  error={saveError && field.key === "key" ? saveError : undefined}
                >
                  <Input
                    type={field.type ?? "text"}
                    inputMode={field.type === "number" ? "decimal" : undefined}
                    min={field.type === "number" ? 0 : undefined}
                    value={draft[field.key] ?? ""}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    placeholder={field.placeholder}
                    maxLength={500}
                  />
                </Field>
              ))}
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDraft({ ...original })}
                disabled={saving}
              >
                Batalkan perubahan
              </Button>
              <Button type="submit" loading={saving}>
                Simpan pengaturan
              </Button>
            </div>
          </form>
        )}
      </Card>

      {can("maintenance.manage") && (
        <div className="mt-4">
          <Card title="Mode Pemeliharaan">
            <MaintenanceControl />
          </Card>
        </div>
      )}
    </div>
  );
}
