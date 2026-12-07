"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { apiGet, apiPost, errorMessage } from "@/lib/api/client";
import {
  Badge,
  Card,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  SummaryCards,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Field, Input, Select, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateID, formatRupiah, formatTimeID } from "@/components/ui/format";

type SaleStatus = "LUNAS" | "TEMPO" | "VOID";

interface SaleListItemDto {
  id: string;
  code: string;
  occurredAt: string;
  customerName: string | null;
  paymentType: string;
  grandTotal: number;
  status: string;
  createdByName?: string | null;
}

interface SaleDetailItemDto {
  productName: string;
  unitCode: string;
  qtyUnit: number;
  qtyBase: number;
  priceAmount: number;
  lineTotal: number;
}

interface SalePaymentDto {
  id?: string;
  method?: string;
  amount?: number;
  paidAmount?: number;
  createdAt?: string;
  occurredAt?: string;
  note?: string;
}

interface SaleDetailDto {
  id: string;
  code: string;
  occurredAt: string;
  customer?: { name?: string | null } | string | null;
  paymentType: string;
  subtotal: number;
  discount: number;
  grandTotal: number;
  paid: number;
  remaining: number;
  status: string;
  items: SaleDetailItemDto[];
  payments?: SalePaymentDto[];
  createdByName?: string | null;
}

interface CustomerOption {
  id: string;
  name: string;
}

interface Filters {
  from: string;
  to: string;
  customerId: string;
  status: string;
}

function todayISO(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function defaultFilters(): Filters {
  const today = todayISO();
  return { from: today, to: today, customerId: "", status: "ALL" };
}

function statusOf(status: string, remaining?: number | null): SaleStatus {
  const s = (status ?? "").toUpperCase();
  if (s.includes("VOID") || s.includes("BATAL")) return "VOID";
  if (s.includes("TEMPO") || s.includes("CREDIT") || s.includes("UNPAID") || s.includes("BELUM")) return "TEMPO";
  if (s.includes("LUNAS") || s.includes("PAID") || s.includes("COMPLETED") || s.includes("SETTLED")) return "LUNAS";
  return (remaining ?? 0) > 0 ? "TEMPO" : "LUNAS";
}

function statusBadge(status: SaleStatus) {
  if (status === "LUNAS") return <Badge tone="green">LUNAS</Badge>;
  if (status === "TEMPO") return <Badge tone="amber">TEMPO</Badge>;
  return <Badge tone="red">VOID</Badge>;
}

function customerOf(sale: SaleDetailDto): string {
  if (typeof sale.customer === "string") return sale.customer;
  return sale.customer?.name || "Pelanggan Umum";
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium text-slate-800">{value}</dd>
    </div>
  );
}

export default function SalesHistoryPage() {
  const toast = useToast();
  const { can } = usePermissions();

  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [applied, setApplied] = useState<Filters>(defaultFilters);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [selectedCustomerName, setSelectedCustomerName] = useState("");

  const [rows, setRows] = useState<SaleListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SaleDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailReloadKey, setDetailReloadKey] = useState(0);
  const [printing, setPrinting] = useState(false);

  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [voidReasonError, setVoidReasonError] = useState<string | null>(null);
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);

  const dateError = filters.from && filters.to && filters.from > filters.to ? "Tanggal awal tidak boleh setelah tanggal akhir." : null;

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void apiGet<{ items?: CustomerOption[] }>(`/api/customers?search=${encodeURIComponent(customerQuery)}`)
        .then((res) => {
          if (active) setCustomers(Array.isArray(res?.items) ? res.items : []);
        })
        .catch(() => {
          if (active) setCustomers([]);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [customerQuery]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      from: applied.from,
      to: applied.to,
      page: "1",
    });
    if (applied.customerId) params.set("customerId", applied.customerId);
    if (applied.status && applied.status !== "ALL") params.set("status", applied.status);

    void apiGet<{ items?: SaleListItemDto[] }>(`/api/sales?${params.toString()}`)
      .then((res) => {
        if (active) setRows(Array.isArray(res?.items) ? res.items : []);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setRows([]);
        setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applied, reloadKey]);

  useEffect(() => {
    if (!detailId) return;
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    setDetail(null);
    void apiGet<SaleDetailDto>(`/api/sales/${encodeURIComponent(detailId)}`)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err: unknown) => {
        if (active) setDetailError(errorMessage(err));
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [detailId, detailReloadKey]);

  const customerOptions = useMemo(() => {
    const options = [...customers];
    if (filters.customerId && !options.some((c) => c.id === filters.customerId) && selectedCustomerName) {
      options.unshift({ id: filters.customerId, name: selectedCustomerName });
    }
    return options;
  }, [customers, filters.customerId, selectedCustomerName]);

  const summary = useMemo(() => {
    let omzet = 0;
    let paid = 0;
    let tempo = 0;
    for (const row of rows) {
      if (statusOf(row.status) === "VOID") continue;
      omzet += row.grandTotal ?? 0;
      if (statusOf(row.status) === "LUNAS") paid += row.grandTotal ?? 0;
      else tempo += row.grandTotal ?? 0;
    }
    return { omzet, paid, tempo, count: rows.length };
  }, [rows]);

  const columns: Column<SaleListItemDto>[] = [
    {
      key: "code",
      label: "Kode",
      render: (row) => <span className="font-semibold text-slate-800">{row.code}</span>,
    },
    {
      key: "occurredAt",
      label: "Waktu",
      render: (row) => (
        <div className="whitespace-nowrap">
          <div>{formatDateID(row.occurredAt)}</div>
          <div className="text-xs text-slate-500">{formatTimeID(row.occurredAt)}</div>
        </div>
      ),
    },
    {
      key: "customer",
      label: "Pelanggan",
      render: (row) => row.customerName || <span className="text-slate-400">Umum</span>,
    },
    {
      key: "paymentType",
      label: "Tipe Bayar",
      render: (row) => (
        <Badge tone={row.paymentType === "TEMPO" ? "amber" : row.paymentType === "TUNAI" ? "blue" : "slate"}>
          {row.paymentType || "—"}
        </Badge>
      ),
    },
    {
      key: "grandTotal",
      label: "Total",
      align: "right",
      render: (row) => <span className="font-semibold tabular-nums">{formatRupiah(row.grandTotal)}</span>,
    },
    {
      key: "status",
      label: "Status",
      render: (row) => statusBadge(statusOf(row.status)),
    },
    {
      key: "createdByName",
      label: "Kasir",
      render: (row) => row.createdByName || "—",
    },
    {
      key: "actions",
      label: "Aksi",
      align: "right",
      render: (row) => (
        <div className="flex justify-end gap-1.5">
          <Button
            size="sm"
            variant="outline"
            aria-label={`Lihat detail ${row.code}`}
            onClick={() => {
              setVoidOpen(false);
              setDetailId(row.id);
            }}
          >
            Detail
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Cetak faktur ${row.code}`}
            onClick={() => void printFakturFromRow(row.id)}
          >
            Cetak
          </Button>
        </div>
      ),
    },
  ];

  const itemColumns: Column<SaleDetailItemDto>[] = [
    { key: "product", label: "Produk", render: (row) => <span className="font-medium">{row.productName}</span> },
    { key: "unit", label: "Unit", render: (row) => row.unitCode || "—" },
    { key: "qty", label: "Qty", align: "right", render: (row) => `${row.qtyUnit ?? 0} ${row.unitCode ?? ""}`.trim() },
    { key: "qtyBase", label: "Qty Base", align: "right", render: (row) => row.qtyBase ?? 0 },
    { key: "price", label: "Harga", align: "right", render: (row) => formatRupiah(row.priceAmount) },
    { key: "lineTotal", label: "Subtotal", align: "right", render: (row) => formatRupiah(row.lineTotal) },
  ];

  function openPopup(url: string): void {
    if (!window.open(url, "_blank", "noopener,noreferrer")) {
      toast.error("Popup diblokir browser. Izinkan popup untuk mencetak.");
    }
  }

  async function printFakturFromRow(id: string): Promise<void> {
    const popup = window.open("", "_blank");
    try {
      await apiPost(`/api/sales/${encodeURIComponent(id)}/print-count`);
      const url = `/cetak/faktur/${encodeURIComponent(id)}`;
      if (popup && !popup.closed) popup.location.href = url;
      else openPopup(url);
      toast.success("Faktur siap dicetak");
      setReloadKey((key) => key + 1);
    } catch (err) {
      popup?.close();
      toast.error(errorMessage(err));
    }
  }

  async function printFaktur(): Promise<void> {
    if (!detail) return;
    setPrinting(true);
    await printFakturFromRow(detail.id);
    setPrinting(false);
  }

  function applyFilters(): void {
    if (dateError) return;
    setApplied({ ...filters });
  }

  function resetFilters(): void {
    const next = defaultFilters();
    setFilters(next);
    setApplied(next);
    setCustomerQuery("");
    setSelectedCustomerName("");
  }

  async function submitVoid(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!detail) return;
    const reason = voidReason.trim();
    if (!reason) {
      setVoidReasonError("Alasan pembatalan wajib diisi.");
      return;
    }
    setVoiding(true);
    setVoidError(null);
    try {
      await apiPost(`/api/sales/${encodeURIComponent(detail.id)}/void`, { reason });
      toast.success("Transaksi berhasil dibatalkan");
      setVoidOpen(false);
      setDetailId(null);
      setVoidReason("");
      setVoidReasonError(null);
      setReloadKey((key) => key + 1);
    } catch (err) {
      const message = errorMessage(err);
      setVoidError(message);
      toast.error(message);
    } finally {
      setVoiding(false);
    }
  }

  const canVoid = can("sale.void") && detail !== null && statusOf(detail.status, detail.remaining) !== "VOID";

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <PageHeader
        title="Riwayat Penjualan"
        subtitle="Cari transaksi, lihat detail, cetak faktur, dan batalkan penjualan."
        actions={<Badge tone="blue">Total transaksi: {summary.count}</Badge>}
      />

      {error && <ErrorBanner message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

      <SummaryCards
        items={[
          { label: "Jumlah Transaksi", value: String(summary.count) },
          { label: "Omzet", value: formatRupiah(summary.omzet) },
          { label: "Sudah Dibayar", value: formatRupiah(summary.paid), tone: "text-emerald-700" },
          { label: "Sisa Tempo", value: formatRupiah(summary.tempo), tone: "text-amber-700" },
        ]}
      />

      <Card title="Filter Riwayat" className="mb-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Input
            type="date"
            label="Dari"
            value={filters.from}
            max={filters.to || undefined}
            onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
          />
          <Input
            type="date"
            label="Sampai"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
          />
          <Input
            label="Cari Pelanggan"
            placeholder="Nama pelanggan"
            value={customerQuery}
            onChange={(e) => setCustomerQuery(e.target.value)}
          />
          <Select
            label="Pelanggan"
            value={filters.customerId}
            onChange={(e) => {
              const id = e.target.value;
              const found = customerOptions.find((c) => c.id === id);
              setFilters((f) => ({ ...f, customerId: id }));
              setSelectedCustomerName(found?.name ?? "");
            }}
          >
            <option value="">Semua pelanggan</option>
            {customerOptions.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>
          <Select
            label="Status"
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
          >
            <option value="ALL">Semua status</option>
            <option value="LUNAS">LUNAS</option>
            <option value="TEMPO">TEMPO</option>
            <option value="VOID">VOID</option>
          </Select>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={applyFilters} disabled={Boolean(dateError)} loading={loading}>
            Terapkan
          </Button>
          <Button variant="outline" onClick={resetFilters} disabled={loading}>
            Reset
          </Button>
          {dateError && <span className="text-xs font-medium text-red-600" role="alert">{dateError}</span>}
        </div>
      </Card>

      <Card title="Daftar Transaksi">
        <DataTable
          columns={columns}
          rows={rows}
          loading={loading}
          rowKey={(row) => row.id}
          emptyTitle="Tidak ada transaksi pada rentang ini"
        />
      </Card>

      <Modal
        open={detailId !== null}
        onClose={() => {
          setDetailId(null);
          setVoidOpen(false);
        }}
        title={detail ? `Detail ${detail.code}` : "Detail Transaksi"}
        width="max-w-3xl"
      >
        {detailLoading && <LoadingBlock label="Memuat detail transaksi…" />}
        {!detailLoading && detailError && (
          <ErrorBanner message={detailError} onRetry={() => setDetailReloadKey((key) => key + 1)} />
        )}
        {!detailLoading && !detailError && detail && (
          <div className="space-y-5">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-3">
              <InfoRow label="Kode" value={detail.code} />
              <InfoRow label="Waktu" value={`${formatDateID(detail.occurredAt, true)}`} />
              <InfoRow label="Pelanggan" value={customerOf(detail)} />
              <InfoRow label="Tipe Bayar" value={detail.paymentType || "—"} />
              <InfoRow label="Kasir" value={detail.createdByName || "—"} />
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Status</dt>
                <dd className="mt-0.5">{statusBadge(statusOf(detail.status, detail.remaining))}</dd>
              </div>
            </dl>

            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-800">Item Transaksi</h3>
              {detail.items.length === 0 ? (
                <EmptyState title="Tidak ada item" />
              ) : (
                <DataTable columns={itemColumns} rows={detail.items} rowKey={(row, index) => `${row.productName}-${index}`} compact />
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-3">
                <h3 className="mb-2 text-sm font-bold text-slate-800">Ringkasan Pembayaran</h3>
                <dl className="space-y-1.5 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-slate-600">Subtotal</dt><dd className="tabular-nums">{formatRupiah(detail.subtotal)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-slate-600">Diskon</dt><dd className="tabular-nums">-{formatRupiah(detail.discount)}</dd></div>
                  <div className="flex justify-between gap-3 border-t border-slate-200 pt-1.5"><dt className="font-bold">Grand Total</dt><dd className="font-bold tabular-nums">{formatRupiah(detail.grandTotal)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-slate-600">Dibayar</dt><dd className="tabular-nums">{formatRupiah(detail.paid)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-slate-600">Sisa</dt><dd className="font-semibold tabular-nums text-amber-700">{formatRupiah(detail.remaining)}</dd></div>
                </dl>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <h3 className="mb-2 text-sm font-bold text-slate-800">Riwayat Pembayaran</h3>
                {!detail.payments || detail.payments.length === 0 ? (
                  <EmptyState title="Belum ada pembayaran tambahan" />
                ) : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {detail.payments.map((payment, index) => (
                      <li key={payment.id ?? index} className="flex items-center justify-between gap-3 py-1.5">
                        <div>
                          <p className="font-medium text-slate-800">{payment.method || "Pembayaran"}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatDateID(payment.createdAt ?? payment.occurredAt, true)}
                          </p>
                        </div>
                        <span className="tabular-nums">{formatRupiah(payment.amount ?? payment.paidAmount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
              <Button variant="outline" onClick={() => openPopup(`/cetak/surat-jalan/${encodeURIComponent(detail.id)}`)}>
                Cetak Surat Jalan
              </Button>
              <Button variant="secondary" loading={printing} onClick={() => void printFaktur()}>
                Cetak Faktur
              </Button>
              {canVoid && (
                <Button
                  variant="danger"
                  onClick={() => {
                    setVoidReason("");
                    setVoidReasonError(null);
                    setVoidError(null);
                    setVoidOpen(true);
                  }}
                >
                  Void
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={voidOpen && detailId !== null}
        onClose={() => {
          setVoidOpen(false);
          setVoidError(null);
        }}
        title="Konfirmasi Pembatalan"
        width="max-w-md"
      >
        <form onSubmit={(e) => void submitVoid(e)} className="space-y-4" noValidate>
          <p className="text-sm text-slate-600">
            Transaksi <span className="font-semibold text-slate-800">{detail?.code}</span> akan dibatalkan. Tindakan ini tidak dapat diurungkan.
          </p>
          {voidError && <ErrorBanner message={voidError} />}
          <Field label="Alasan pembatalan" required error={voidReasonError ?? undefined}>
            <Textarea
              value={voidReason}
              rows={3}
              placeholder="Contoh: barang dikembalikan pelanggan"
              aria-invalid={Boolean(voidReasonError)}
              error={voidReasonError ?? undefined}
              onChange={(e) => {
                setVoidReason(e.target.value);
                if (voidReasonError) setVoidReasonError(null);
              }}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setVoidOpen(false)} disabled={voiding}>
              Batal
            </Button>
            <Button type="submit" variant="danger" loading={voiding}>
              Konfirmasi Void
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
