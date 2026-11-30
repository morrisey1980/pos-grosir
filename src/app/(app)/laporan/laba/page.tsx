"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { apiGet, errorMessage } from "@/lib/api/client";
import {
  Card,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  SummaryCards,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Field, Input, Select } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateID, formatNumber, formatRupiah } from "@/components/ui/format";

type Period = "total" | "daily" | "monthly";

interface ProfitRow {
  key?: string;
  productId?: string;
  label?: string;
  productName?: string;
  qty?: number;
  revenue?: number;
  cogs?: number;
  grossProfit?: number;
  profit?: number;
  marginPct?: number;
}

interface ProfitSummary {
  qty?: number;
  revenue?: number;
  cogs?: number;
  grossProfit?: number;
  profit?: number;
  marginPct?: number;
}

interface ProfitReportDto {
  summary?: ProfitSummary;
  totals?: ProfitSummary;
  items?: ProfitRow[];
  rows?: ProfitRow[];
}

interface Filters {
  period: Period;
  from: string;
  to: string;
}

function isoToday(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function defaultFilters(): Filters {
  const today = isoToday();
  return { period: "total", from: `${today.slice(0, 8)}01`, to: today };
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export default function LaporanLabaPage() {
  const { can, isLoading: permissionLoading } = usePermissions();
  const allowed = can("report.profit");

  const [draft, setDraft] = useState<Filters>(defaultFilters);
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [data, setData] = useState<ProfitReportDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      period: filters.period,
      from: filters.from,
      to: filters.to,
    });
    try {
      const result = await apiGet<ProfitReportDto>(`/api/reports/profit?${params.toString()}`);
      if (id !== requestId.current) return;
      setData(result ?? {});
    } catch (cause) {
      if (id !== requestId.current) return;
      setData(null);
      setError(errorMessage(cause));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    // Tidak ada request sama sekali ketika pengguna tidak memiliki izin.
    if (permissionLoading || !allowed) return;
    void load();
  }, [allowed, load, permissionLoading]);

  const items = useMemo<ProfitRow[]>(() => {
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.rows)) return data.rows;
    return [];
  }, [data]);

  const summary = data?.summary ?? data?.totals ?? {};
  const profit = num(summary.grossProfit ?? summary.profit);

  const columns = useMemo<Column<ProfitRow>[]>(
    () => [
      {
        key: "product",
        label: "Produk",
        render: (row) => (
          <span className="font-medium text-slate-800">{row.label || row.productName || "—"}</span>
        ),
      },
      {
        key: "qty",
        label: "Qty",
        align: "right",
        render: (row) => formatNumber(row.qty),
      },
      {
        key: "revenue",
        label: "Omzet",
        align: "right",
        render: (row) => formatRupiah(row.revenue),
      },
      {
        key: "cogs",
        label: "HPP",
        align: "right",
        render: (row) => formatRupiah(row.cogs),
      },
      {
        key: "profit",
        label: "Laba / Rugi",
        align: "right",
        render: (row) => {
          const value = num(row.grossProfit ?? row.profit);
          return (
            <span className={`font-semibold ${value < 0 ? "text-red-600" : "text-teal-700"}`}>
              {formatRupiah(value)}
            </span>
          );
        },
      },
      {
        key: "marginPct",
        label: "Margin",
        align: "right",
        render: (row) => `${formatNumber(row.marginPct)}%`,
      },
    ],
    []
  );

  function applyFilters(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setError("Tanggal mulai tidak boleh setelah tanggal akhir.");
      return;
    }
    setFilters({ ...draft });
  }

  function resetFilters(): void {
    const initial = defaultFilters();
    setDraft(initial);
    setFilters(initial);
  }

  if (permissionLoading) {
    return (
      <>
        <PageHeader title="Laporan Laba/Rugi" subtitle="Memeriksa hak akses…" />
        <Card>
          <LoadingBlock label="Memuat data sesi…" />
        </Card>
      </>
    );
  }

  if (!allowed) {
    return (
      <>
        <PageHeader title="Laporan Laba/Rugi" />
        <Card title="Akses ditolak">
          <p className="text-sm text-slate-600">
            Akses ditolak. Laporan laba/rugi hanya tersedia untuk Owner.
          </p>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Laporan Laba/Rugi" subtitle="Laporan sensitif — hanya untuk Owner." />

      <Card title="Filter laporan" className="mb-5">
        <form onSubmit={applyFilters} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Periode">
            <Select
              value={draft.period}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, period: event.target.value as Period }))
              }
            >
              <option value="total">Total</option>
              <option value="daily">Harian</option>
              <option value="monthly">Bulanan</option>
            </Select>
          </Field>
          <Field label="Dari tanggal">
            <Input
              type="date"
              value={draft.from}
              onChange={(event) => setDraft((prev) => ({ ...prev, from: event.target.value }))}
              required
            />
          </Field>
          <Field label="Sampai tanggal">
            <Input
              type="date"
              value={draft.to}
              onChange={(event) => setDraft((prev) => ({ ...prev, to: event.target.value }))}
              required
            />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Button type="submit" loading={loading}>
              Terapkan
            </Button>
            <Button type="button" variant="outline" onClick={resetFilters}>
              Reset
            </Button>
            <Button type="button" variant="ghost" onClick={() => void load()} disabled={loading}>
              Muat ulang
            </Button>
          </div>
        </form>
      </Card>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <SummaryCards
          items={[
            { label: "Omzet", value: formatRupiah(summary.revenue) },
            { label: "HPP", value: formatRupiah(summary.cogs) },
            {
              label: profit < 0 ? "Rugi" : "Laba",
              value: formatRupiah(profit),
              tone: profit < 0 ? "text-red-600" : "text-teal-700",
            },
            { label: "Margin", value: `${formatNumber(summary.marginPct)}%` },
          ]}
        />
      )}

      <Card
        title="Laba per produk"
        action={
          !loading && items.length > 0 ? (
            <span className="text-xs text-slate-500">
              {formatDateID(filters.from)} – {formatDateID(filters.to)}
            </span>
          ) : undefined
        }
      >
        {loading ? (
          <LoadingBlock label="Memuat laporan laba…" />
        ) : (
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(row, index) => String(row.key ?? row.productId ?? row.label ?? index)}
            emptyTitle={error ? "Laporan tidak tersedia" : "Belum ada penjualan pada rentang ini"}
            compact
          />
        )}
      </Card>
    </>
  );
}
