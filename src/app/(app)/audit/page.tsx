"use client";

// Log audit — OWNER only (permission `audit.view`). Filter aksi & rentang
// tanggal, dengan penanda warna untuk aksi sensitif.

import { useCallback, useEffect, useState } from "react";
import { apiGet, errorMessage } from "@/lib/api/client";
import {
  Badge,
  Card,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Field, Input, Select } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateID, formatTimeID } from "@/components/ui/format";

type Tone = "slate" | "green" | "amber" | "red" | "blue" | "teal";

interface AuditActor {
  id?: string | null;
  name?: string | null;
  role?: string | null;
}

interface AuditItem {
  id: string;
  createdAt: string;
  action: string;
  entity?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  actor?: AuditActor | null;
  detail?: string | null;
}

interface ListMeta {
  page: number;
  pageSize: number;
  total: number;
}

interface AuditData {
  items?: AuditItem[];
  meta?: ListMeta;
}

const PAGE_SIZE = 20;

const ACTION_OPTIONS = [
  { value: "", label: "Semua aksi" },
  { value: "LOGIN_SUCCESS", label: "Login berhasil" },
  { value: "LOGIN_FAILED", label: "Login gagal" },
  { value: "SALE_CREATED", label: "Penjualan dibuat" },
  { value: "SALE_VOIDED", label: "Penjualan dibatalkan" },
  { value: "PRICE_TIER_CHANGED", label: "Tier harga diubah" },
  { value: "PROFIT_REPORT_VIEWED", label: "Laporan laba dilihat" },
  { value: "COST_ACCESS_DENIED", label: "Akses HPP ditolak" },
  { value: "ACCESS_DENIED", label: "Akses ditolak" },
  { value: "STOCK_NEGATIVE_FROM_OFFLINE", label: "Stok negatif dari offline" },
  { value: "SETTINGS_CHANGED", label: "Pengaturan diubah" },
  { value: "USER_CREATED", label: "Pengguna dibuat" },
  { value: "USER_PASSWORD_RESET", label: "Password direset" },
  { value: "USER_ROLE_CHANGED", label: "Role diubah" },
  { value: "MAINTENANCE_ENABLED", label: "Pemeliharaan diaktifkan" },
  { value: "MAINTENANCE_DISABLED", label: "Pemeliharaan dinonaktifkan" },
  { value: "MAINTENANCE_UPDATED", label: "Pemeliharaan diperbarui" },
];

const SENSITIVE: Record<string, Tone> = {
  COST_ACCESS_DENIED: "red",
  ACCESS_DENIED: "red",
  SALE_VOIDED: "amber",
  PROFIT_REPORT_VIEWED: "amber",
  PRICE_TIER_CHANGED: "amber",
  STOCK_NEGATIVE_FROM_OFFLINE: "red",
  MAINTENANCE_ENABLED: "amber",
  MAINTENANCE_DISABLED: "amber",
  MAINTENANCE_UPDATED: "amber",
};

function actionTone(action: string): Tone {
  if (SENSITIVE[action]) return SENSITIVE[action];
  if (action.includes("DENIED") || action.includes("FAILED") || action.includes("VOIDED")) return "red";
  if (action.includes("CHANGED") || action.includes("VIEWED")) return "blue";
  return "slate";
}

function detailText(detail: string | null | undefined, action: string): string {
  // Detail maintenance sengaja diredaksi server untuk non-MASTER.
  if (!detail) return action.startsWith("MAINTENANCE_") ? "disembunyikan" : "—";
  return detail.length > 120 ? `${detail.slice(0, 120)}…` : detail;
}

function buildUrl(params: {
  page: number;
  action: string;
  actorId: string;
  from: string;
  to: string;
}): string {
  const sp = new URLSearchParams();
  sp.set("page", String(params.page));
  if (params.action) sp.set("action", params.action);
  if (params.actorId.trim()) sp.set("actorId", params.actorId.trim());
  if (params.from) sp.set("from", params.from);
  if (params.to) sp.set("to", params.to);
  return `/api/audit-logs?${sp.toString()}`;
}

export default function AuditPage() {
  const toast = useToast();
  const { can, isLoading: permissionsLoading } = usePermissions();
  const allowed = can("audit.view");

  const [action, setAction] = useState("");
  const [actorId, setActorId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<AuditItem[]>([]);
  const [meta, setMeta] = useState<ListMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setError("");
    try {
      const data = await apiGet<AuditData>(buildUrl({ page, action, actorId, from, to }));
      const rows = Array.isArray(data?.items) ? data.items : [];
      setItems(rows);
      setMeta(data?.meta ?? null);
    } catch (cause) {
      const message = errorMessage(cause);
      setError(message);
      toast.error(message);
      setItems([]);
      setMeta(null);
    } finally {
      setLoading(false);
    }
  }, [allowed, page, action, actorId, from, to, toast]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const applyFilter = <T,>(setter: (value: T) => void, value: T) => {
    setter(value);
    setPage(1);
  };

  const hasNext = meta
    ? page * meta.pageSize < meta.total
    : items.length === PAGE_SIZE;

  const columns: Column<AuditItem>[] = [
    {
      key: "createdAt",
      label: "Waktu",
      render: (row) => (
        <div className="whitespace-nowrap">
          <p className="text-xs font-medium text-slate-700">{formatDateID(row.createdAt)}</p>
          <p className="text-[11px] text-slate-500">{formatTimeID(row.createdAt)} WIB</p>
        </div>
      ),
    },
    {
      key: "actor",
      label: "Aktor",
      render: (row) => {
        const name = row.actorName ?? row.actor?.name ?? row.actorId ?? "Sistem";
        const role = row.actorRole ?? row.actor?.role ?? null;
        return (
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-700">{name}</p>
            {role ? <p className="text-[11px] text-slate-500">{role}</p> : null}
          </div>
        );
      },
    },
    {
      key: "action",
      label: "Aksi",
      render: (row) => (
        <Badge tone={actionTone(row.action)}>{row.action}</Badge>
      ),
    },
    {
      key: "entity",
      label: "Entitas",
      render: (row) => {
        const entity = row.entity ?? row.entityType ?? "—";
        return (
          <div className="min-w-0">
            <p className="text-xs text-slate-700">{entity}</p>
            {row.entityId ? (
              <p className="max-w-[160px] truncate text-[11px] text-slate-500" title={row.entityId}>
                {row.entityId}
              </p>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "detail",
      label: "Detail",
      render: (row) => (
        <span className="text-xs text-slate-600" title={row.detail ?? undefined}>
          {detailText(row.detail, row.action)}
        </span>
      ),
    },
  ];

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
        <PageHeader title="Log audit" subtitle="Riwayat aktivitas sensitif sistem." />
        <Card>
          <EmptyState
            title="Akses ditolak"
            description="Anda tidak memiliki izin untuk melihat log audit. Hubungi Owner jika ini keliru."
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="Log audit"
        subtitle="Riwayat aktivitas dan aksi sensitif (khusus Owner)."
        actions={
          <Button size="sm" variant="outline" onClick={() => setReloadKey((n) => n + 1)} disabled={loading}>
            Muat ulang
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <Card className="mb-4">
        <form
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            void load();
          }}
        >
          <Field label="Aksi">
            <Select value={action} onChange={(e) => applyFilter(setAction, e.target.value)}>
              {ACTION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="ID aktor" hint="Opsional">
            <Input
              value={actorId}
              onChange={(e) => applyFilter(setActorId, e.target.value)}
              placeholder="ID pengguna"
            />
          </Field>
          <Field label="Dari tanggal">
            <Input type="date" value={from} onChange={(e) => applyFilter(setFrom, e.target.value)} />
          </Field>
          <Field label="Sampai tanggal">
            <Input type="date" value={to} onChange={(e) => applyFilter(setTo, e.target.value)} />
          </Field>
          <div className="flex items-end sm:col-span-2 lg:col-span-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setAction("");
                setActorId("");
                setFrom("");
                setTo("");
                setPage(1);
              }}
            >
              Bersihkan filter
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <DataTable
          columns={columns}
          rows={items}
          loading={loading}
          rowKey={(row, index) => row.id || `log-${index}`}
          emptyTitle="Tidak ada log"
          compact
        />
        {!loading && items.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <p className="text-xs text-slate-500">
              Halaman {page}
              {meta ? ` · ${meta.total} entri` : ""}
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1 || loading}
                onClick={() => setPage((n) => Math.max(1, n - 1))}
              >
                Sebelumnya
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!hasNext || loading}
                onClick={() => setPage((n) => n + 1)}
              >
                Berikutnya
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
