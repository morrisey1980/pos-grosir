"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { apiGet, errorMessage } from "@/lib/api/client";
import {
  Card,
  EmptyState,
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

interface SalesRow {
  key?: string;
  label?: string;
  transactionCount?: number;
  gross?: number;
  discount?: number;
  net?: number;
  cash?: number;
  credit?: number;
}

interface SalesSummary {
  transactionCount?: number;
  gross?: number;
  discount?: number;
  net?: number;
  cash?: number;
  credit?: number;
}

interface SalesReportDto {
  items?: SalesRow[];
  rows?: SalesRow[];
  summary?: SalesSummary;
  totals?: SalesSummary;
  total?: number;
}

interface CustomerOption {
  id: string;
  name: string;
}

interface Filters {
  from: string;
  to: string;
  customerId: string;
  cashierId: string;
}

function isoToday(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function defaultFilters(): Filters {
  const today = isoToday();
  return { from: `${today.slice(0, 8)}01`, to: today, customerId: "", cashierId: "" };
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export default function LaporanPenjualanPage() {
  const { can } = usePermissions();
  const canSearchCustomer = can("customer.view.transaction");

  const [draft, setDraft] = useState<Filters>(defaultFilters);
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [data, setData] = useState<SalesReportDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [customerQuery, setCustomerQuery] = useState("");
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [customerError, setCustomerError] = useState("");

  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ from: filters.from, to: filters.to, groupBy: "cashier" });
    if (filters.customerId) params.set("customerId", filters.customerId);
    if (filters.cashierId.trim()) params.set("cashierId", filters.cashierId.trim());
    try {
      const result = await apiGet<SalesReportDto>(`/api/reports/sales?${params.toString()}`);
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

  useEffect(() => {
    if (!canSearchCustomer) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ search: customerQuery, pageSize: "20" });
      apiGet<{ items?: CustomerOption[] }>(`/api/customers?${params.toString()}`)
        .then((result) => {
          if (!active) return;
          setCustomers(Array.isArray(result?.items) ? result.items : []);
          setCustomerError("");
        })
        .catch((cause: unknown) => {
          if (active) setCustomerError(errorMessage(cause));
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [canSearchCustomer, customerQuery]);

  const items = useMemo<SalesRow[]>(() => {
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.rows)) return data.rows;
    return [];
  }, [data]);

  const summary = data?.summary ?? data?.totals ?? {};

  const columns = useMemo<Column<SalesRow>[]>(
    () => [
      {
        key: "label",
        label: "Kelompok",
        render: (row) => <span className="font-medium text-slate-800">{row.label || "—"}</span>,
      },
      {
        key: "transactionCount",
        label: "Transaksi",
        align: "right",
        render: (row) => formatNumber(row.transactionCount),
      },
      {
        key: "gross",
        label: "Kotor",
        align: "right",
        render: (row) => formatRupiah(row.gross),
      },
      {
        key: "discount",
        label: "Diskon",
        align: "right",
        render: (row) => formatRupiah(row.discount),
      },
      {
        key: "net",
        label: "Bersih",
        align: "right",
        render: (row) => <span className="font-semibold text-slate-900">{formatRupiah(row.net)}</span>,
      },
      {
        key: "cash",
        label: "Tunai",
        align: "right",
        render: (row) => formatRupiah(row.cash),
      },
      {
        key: "credit",
        label: "Tempo",
        align: "right",
        render: (row) => formatRupiah(row.credit),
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
      <PageHeader
        title="Laporan Penjualan"
        subtitle="Ringkasan transaksi per kasir, pelanggan, atau produk."
      />

      <Card title="Filter laporan" className="mb-5">
        <form onSubmit={applyFilters} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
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
          <Field label="Pelanggan">
            <Select
              value={draft.customerId}
              onChange={(event) => setDraft((prev) => ({ ...prev, customerId: event.target.value }))}
              disabled={!canSearchCustomer}
            >
              <option value="">Semua pelanggan</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Cari pelanggan" hint="Ketik nama untuk mencari opsi.">
            <Input
              type="search"
              value={customerQuery}
              onChange={(event) => setCustomerQuery(event.target.value)}
              placeholder="Nama pelanggan"
              disabled={!canSearchCustomer}
            />
          </Field>
          <Field label="Kasir" hint="ID kasir; kasir hanya melihat transaksinya sendiri.">
            <Input
              type="text"
              value={draft.cashierId}
              onChange={(event) => setDraft((prev) => ({ ...prev, cashierId: event.target.value }))}
              placeholder="ID kasir (opsional)"
              maxLength={64}
            />
          </Field>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-5">
            <Button type="submit" loading={loading}>
              Terapkan filter
            </Button>
            <Button type="button" variant="outline" onClick={resetFilters}>
              Reset
            </Button>
            <Button type="button" variant="ghost" onClick={() => void load()} disabled={loading}>
              Muat ulang
            </Button>
          </div>
        </form>
        {customerError && (
          <p className="mt-2 text-xs text-red-600" role="alert">
            Daftar pelanggan gagal dimuat: {customerError}
          </p>
        )}
      </Card>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <SummaryCards
          items={[
            {
              label: "Transaksi",
              value: formatNumber(summary.transactionCount ?? data.total),
            },
            { label: "Penjualan kotor", value: formatRupiah(summary.gross) },
            { label: "Diskon", value: formatRupiah(summary.discount) },
            {
              label: "Penjualan bersih",
              value: formatRupiah(summary.net ?? summary.gross),
              tone: "text-teal-700",
            },
            { label: "Tunai", value: formatRupiah(summary.cash) },
            { label: "Tempo", value: formatRupiah(summary.credit) },
          ]}
        />
      )}

      <Card
        title="Detail penjualan"
        action={
          !loading && items.length > 0 ? (
            <span className="text-xs text-slate-500">
              {formatDateID(filters.from)} – {formatDateID(filters.to)}
            </span>
          ) : undefined
        }
      >
        {loading ? (
          <LoadingBlock label="Memuat laporan penjualan…" />
        ) : items.length === 0 && error ? (
          <EmptyState title="Laporan tidak tersedia" description="Perbaiki error di atas lalu coba lagi." />
        ) : (
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(row, index) => String(row.key ?? row.label ?? index)}
            emptyTitle="Tidak ada transaksi pada rentang ini"
          />
        )}
      </Card>
    </>
  );
}
