"use client";

// Profil pengguna: data diambil langsung dari GET /api/auth/me (§3.2).

import { useCallback, useEffect, useState } from "react";
import { Badge, Card, ErrorBanner, LoadingBlock, PageHeader } from "@/components/ui/Layout";
import { formatDateID } from "@/components/ui/format";
import { apiGet, errorMessage } from "@/lib/api/client";
import type { MeData } from "@/types/api";
import type { Role } from "@/lib/permissions";

const ROLE_TONE: Record<Role, "teal" | "blue" | "slate" | "amber"> = {
  OWNER: "teal",
  ADMIN: "blue",
  KASIR: "slate",
  MASTER: "amber",
};

const PERMISSION_LABELS: Record<string, string> = {
  "sale.create": "Buat penjualan",
  "sale.view": "Lihat semua penjualan",
  "sale.view.self": "Lihat penjualan sendiri",
  "sale.void": "Void penjualan",
  "product.view": "Lihat produk",
  "product.create": "Tambah produk",
  "product.edit": "Ubah produk",
  "price.edit": "Ubah harga",
  "stock.view": "Lihat stok",
  "stock.in": "Stok masuk",
  "stock.adjust": "Penyesuaian stok",
  "customer.view.transaction": "Lihat pelanggan (transaksi)",
  "customer.view.full": "Lihat data pelanggan lengkap",
  "customer.edit": "Ubah pelanggan",
  "receivable.view": "Lihat piutang",
  "receivable.receive": "Terima pembayaran piutang",
  "report.sales": "Laporan penjualan",
  "report.sales.self": "Laporan penjualan sendiri",
  "report.profit": "Laporan laba",
  "cost.view": "Lihat harga modal",
  "user.manage": "Kelola pengguna",
  "settings.manage": "Kelola pengaturan",
  "audit.view": "Lihat audit",
  "maintenance.manage": "Kelola pemeliharaan",
};

export default function ProfilPage() {
  const [data, setData] = useState<MeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiGet<MeData>("/api/auth/me"));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <PageHeader title="Profil" subtitle="Akun yang sedang digunakan pada perangkat ini" />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {loading ? (
        <Card>
          <LoadingBlock label="Memuat profil…" />
        </Card>
      ) : !data ? (
        <Card>
          <p className="text-sm text-slate-600">Data profil tidak tersedia.</p>
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
          <Card title="Identitas">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-teal-100 text-sm font-bold text-teal-800" aria-hidden>
                {data.user.name.slice(0, 2).toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="truncate text-base font-bold text-slate-900">{data.user.name}</p>
                <p className="text-xs text-slate-500">@{data.user.username}</p>
              </div>
            </div>

            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Role</dt>
                <dd><Badge tone={ROLE_TONE[data.user.role]}>{data.user.role}</Badge></dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">ID pengguna</dt>
                <dd className="truncate font-mono text-xs text-slate-700">{data.user.id}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Shift dimulai</dt>
                <dd className="text-right text-xs text-slate-700">
                  {data.shift?.startedAt ? formatDateID(data.shift.startedAt, true) : "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Status password</dt>
                <dd>
                  {data.user.mustChangePassword ? (
                    <Badge tone="amber">Perlu diganti</Badge>
                  ) : (
                    <Badge tone="green">Aktif</Badge>
                  )}
                </dd>
              </div>
            </dl>
          </Card>

          <Card
            title="Hak akses"
            action={<Badge tone="slate">{data.permissions.length} permission</Badge>}
          >
            {data.permissions.length === 0 ? (
              <p className="text-sm text-slate-600">Tidak ada permission yang dikirim server.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {data.permissions.map((permission) => (
                  <li
                    key={permission}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    <p className="text-xs font-semibold text-slate-800">
                      {PERMISSION_LABELS[permission] ?? permission}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500">{permission}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
