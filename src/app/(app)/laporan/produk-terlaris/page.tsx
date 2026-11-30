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
import { Field, Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { formatDateID, formatNumber, formatRupiah } from "@/components/ui/format";

interface TopProductRow {
  rank?: number;
  productId?: string;
  key?: string;
  label?: string;
  productName?: string;
  qty?: number;
  revenue?: number;
  transactionCount?: number;
}

interface TopProductsDto {
  items?: TopProductRow[];
  rows?: TopProductRow[];
}

interface Filters {
  from: string;
  to: string;
}

function isoToday(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function defaultFilters(): Filters {
  const today = isoToday();
  return { from: `${today.slice(0, 8)}01`, to: today };
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export default function LaporanProdukTerlarisPage() {
  const [draft, setDraft] = useState<Filters>(defaultFilters);
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [data, setData] = useState<TopProductsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ from: filters.from, to: filters.to });
    try {
      const result = await apiGet<TopProductsDto>(`/api/reports/top-products?${params.toString()}`);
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
    void load();
  }, [load]);

  const items = useMemo<TopProductRow[]>(() => {
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.rows)) return data.rows;
    return [];
  }, [data]);

  const ranked = useMemo<TopProductRow[]>(
    () => items.map((row, index) => ({ ...row, rank: index + 1 })),
    [items]
  );

  const totalQty = items.reduce((sum, row) => sum + num(row.qty), 0);
  const totalRevenue = items.reduce((sum, row) => sum + num(row.revenue), 0);

  const columns = useMemo<Column<TopProductRow>[]>(
    () => [
      {
        key: "rank",
        label: "#",
        align: "center",
        render: (row) => (
          <span className="font-semibold tabular-nums text-slate-500">{row.rank}</span>
        ),
      },
      {
        key: "product",
        label: "Produk",
        render: (row) => (
          <span className="font-medium text-slate-800">{row.label || row.productName || "—"}</span>
        ),
      },
      {
        key: "qty",
        label: "Terjual",
        align: "right",
        render: (row) => formatNumber(row.qty),
      },
      {
        key: "transactionCount",
        label: "Transaksi",
        align: "right",
        render: (row) => formatNumber(row.transactionCount),
      },
      {
        key: "revenue",
        label: "Omzet",
        align: "right",
        render: (row) => <span className="font-semibold text-slate-900">{formatRupiah(row.revenue)}</span>,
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

  return (
    <>
      <PageHeader title="Produk Terlaris" subtitle="Peringkat produk berdasarkan omzet penjualan." />

      <Card title="Rentang tanggal" className="mb-5">
        <form onSubmit={applyFilters} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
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
            { label: "Jenis produk", value: formatNumber(items.length) },
            { label: "Total terjual", value: formatNumber(totalQty) },
            { label: "Total omzet", value: formatRupiah(totalRevenue), tone: "text-teal-700" },
            {
              label: "Periode",
              value: `${formatDateID(filters.from)} – ${formatDateID(filters.to)}`,
            },
          ]}
        />
      )}

      <Card title="Peringkat produk">
        {loading ? (
          <LoadingBlock label="Memuat produk terlaris…" />
        ) : (
          <DataTable
            columns={columns}
            rows={ranked}
            rowKey={(row, index) => String(row.productId ?? row.key ?? row.label ?? index)}
            emptyTitle={error ? "Laporan tidak tersedia" : "Belum ada produk terjual pada rentang ini"}
            compact
          />
        )}
      </Card>
    </>
  );
}
