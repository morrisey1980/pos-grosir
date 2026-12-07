"use client";

import { useEffect, useState, type FormEvent } from "react";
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
import { DataTable } from "@/components/ui/Table";
import { Field, Input, Select, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateID, formatRupiah } from "@/components/ui/format";

type StatusFilter = "" | "unpaid" | "partial" | "overdue" | "paid";
type PaymentMethod = "TUNAI" | "TRANSFER" | "QRIS";
type BadgeTone = "slate" | "green" | "amber" | "red" | "blue" | "teal";

interface ReceivableItemDto {
  saleId: string;
  saleCode: string;
  customerId?: string;
  customerName: string;
  total: number;
  paid: number;
  remaining: number;
  dueDate: string;
  status: string;
}

interface ReceivableSummaryDto {
  totalReceivable?: number;
  overdue?: number;
  dueSoon?: number;
  paidThisMonth?: number;
}

interface ReceivableDetail {
  kind: "customer" | "sale";
  code: string;
  customerName: string;
  total: number;
  paid: number;
  remaining: number;
  dueDate: string;
  status: string;
}

interface PaymentDto {
  id: string | number;
  amount: number;
  method: string;
  occurredAt: string;
  note?: string;
}

type DetailResponse = { kind?: unknown; [key: string]: unknown };

const STATUS_LABEL: Record<string, string> = {
  unpaid: "Belum dibayar",
  partial: "Sebagian",
  overdue: "Jatuh tempo",
  paid: "Lunas",
};

const STATUS_TONE: Record<string, BadgeTone> = {
  unpaid: "amber",
  partial: "blue",
  overdue: "red",
  paid: "green",
};

function asText(value: unknown, fallback = "—"): string {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function asNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/[^\d.-]/g, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function normalizePayments(value: unknown): PaymentDto[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw, index) => {
    const row = (raw ?? {}) as Record<string, unknown>;
    return {
      id: typeof row.id === "string" || typeof row.id === "number" ? row.id : index,
      amount: asNumber(row.amount),
      method: asText(row.method, "-"),
      occurredAt: asText(row.occurredAt, ""),
      note: typeof row.note === "string" && row.note.trim() ? row.note : undefined,
    };
  });
}

function localDateInput(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export default function ReceivablesPage() {
  const toast = useToast();
  const { can, isLoading: permissionsLoading } = usePermissions();
  const allowed = can("receivable.view");
  const canReceive = can("receivable.receive");

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("");
  const [reloadKey, setReloadKey] = useState(0);
  const [items, setItems] = useState<ReceivableItemDto[]>([]);
  const [summary, setSummary] = useState<ReceivableSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [summaryError, setSummaryError] = useState("");

  const [selected, setSelected] = useState<ReceivableItemDto | null>(null);
  const [detail, setDetail] = useState<ReceivableDetail | null>(null);
  const [payments, setPayments] = useState<PaymentDto[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [remainingAmount, setRemainingAmount] = useState(0);

  const [amountInput, setAmountInput] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("TUNAI");
  const [occurredAt, setOccurredAt] = useState("");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState("");
  const [amountError, setAmountError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!allowed) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setListError("");
    setSummaryError("");

    const query = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : "";
    void Promise.allSettled([
      apiGet<{ items?: ReceivableItemDto[] }>(`/api/receivables${query}`),
      apiGet<ReceivableSummaryDto>("/api/receivables/summary"),
    ])
      .then(([listResult, summaryResult]) => {
        if (!active) return;
        if (listResult.status === "fulfilled") {
          setItems(Array.isArray(listResult.value.items) ? listResult.value.items : []);
        } else {
          setItems([]);
          setListError(errorMessage(listResult.reason));
        }
        if (summaryResult.status === "fulfilled") {
          setSummary(summaryResult.value);
        } else {
          setSummary(null);
          setSummaryError(errorMessage(summaryResult.reason));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [allowed, statusFilter, reloadKey]);

  async function loadDetail(saleId: string, fallback?: ReceivableItemDto) {
    setDetailLoading(true);
    setDetailError("");
    try {
      const [detailResponse, paymentsResponse] = await Promise.all([
        apiGet<DetailResponse>(`/api/receivables/${encodeURIComponent(saleId)}`),
        apiGet<{ items?: unknown }>(`/api/receivables/${encodeURIComponent(saleId)}/payments`),
      ]);

      const total = asNumber(detailResponse.total) || asNumber(fallback?.total);
      const paid = asNumber(detailResponse.paid) || asNumber(fallback?.paid);
      const computedRemaining = asNumber(detailResponse.remaining) || Math.max(0, total - paid);
      const remaining =
        computedRemaining || Math.max(0, asNumber(fallback?.remaining)) || Math.max(0, total - paid);

      setDetail({
        kind: detailResponse.kind === "customer" ? "customer" : "sale",
        code: asText(detailResponse.saleCode, fallback?.saleCode ?? "—"),
        customerName: asText(detailResponse.customerName, fallback?.customerName ?? "—"),
        total,
        paid,
        remaining,
        dueDate: asText(detailResponse.dueDate, fallback?.dueDate ?? ""),
        status: asText(detailResponse.status, fallback?.status ?? ""),
      });
      setRemainingAmount(remaining);
      setPayments(normalizePayments(paymentsResponse.items));
    } catch (error) {
      setDetail(null);
      setPayments([]);
      setDetailError(errorMessage(error));
    } finally {
      setDetailLoading(false);
    }
  }

  function openDetail(row: ReceivableItemDto) {
    setSelected(row);
    setDetail(null);
    setPayments([]);
    setDetailError("");
    setAmountInput("");
    setFormError("");
    setAmountError("");
    setMethod("TUNAI");
    setOccurredAt(localDateInput());
    setNote("");
    void loadDetail(row.saleId, row);
  }

  function closeDetail() {
    setSelected(null);
    setDetail(null);
    setPayments([]);
    setDetailError("");
    setFormError("");
    setSaving(false);
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;

    const amount = Number(amountInput);
    if (!Number.isFinite(amount) || amount <= 0) {
      setAmountError("Jumlah bayar harus lebih dari 0.");
      return;
    }
    if (amount > remainingAmount) {
      setAmountError(`Jumlah bayar tidak boleh melebihi sisa ${formatRupiah(remainingAmount)}.`);
      return;
    }

    setSaving(true);
    setFormError("");
    setAmountError("");
    try {
      await apiPost(`/api/receivables/${encodeURIComponent(selected.saleId)}/payments`, {
        amount,
        method,
        ...(occurredAt ? { occurredAt } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      toast.success("Pembayaran berhasil dicatat.");
      setAmountInput("");
      setNote("");
      setReloadKey((key) => key + 1);
      await loadDetail(selected.saleId, selected);
    } catch (error) {
      const message = errorMessage(error);
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  const summaryItems = [
    { label: "Total Piutang", value: formatRupiah(summary?.totalReceivable ?? 0) },
    {
      label: "Jatuh Tempo",
      value: formatRupiah(summary?.overdue ?? 0),
      tone: "text-red-600",
    },
    {
      label: "Jatuh Tempo Dekat",
      value: formatRupiah(summary?.dueSoon ?? 0),
      tone: "text-amber-700",
    },
    ...(summary?.paidThisMonth !== undefined
      ? [{ label: "Dibayar Bulan Ini", value: formatRupiah(summary.paidThisMonth) }]
      : []),
  ];

  if (permissionsLoading) {
    return (
      <div className="p-4 sm:p-6">
        <PageHeader title="Piutang" subtitle="Memeriksa izin akses…" />
        <LoadingBlock label="Memeriksa akses…" />
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="p-4 sm:p-6">
        <PageHeader title="Piutang" subtitle="Pantau tagihan dan pembayaran pelanggan." />
        <Card>
          <EmptyState
            title="Akses ditolak"
            description="Anda tidak memiliki izin untuk melihat piutang. Hubungi administrator jika ini keliru."
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="Piutang"
        subtitle="Pantau tagihan, jatuh tempo, dan pembayaran pelanggan."
      />

      <SummaryCards items={summaryItems} />

      {summaryError && <ErrorBanner message={summaryError} onRetry={() => setReloadKey((k) => k + 1)} />}
      {listError && <ErrorBanner message={listError} onRetry={() => setReloadKey((k) => k + 1)} />}

      <Card
        title="Daftar Piutang"
        action={
          <div className="w-full sm:w-48">
            <Select
              aria-label="Filter status piutang"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
            >
              <option value="">Semua status</option>
              <option value="unpaid">Belum dibayar</option>
              <option value="partial">Sebagian</option>
              <option value="overdue">Jatuh tempo</option>
              <option value="paid">Lunas</option>
            </Select>
          </div>
        }
      >
        <DataTable<ReceivableItemDto>
          columns={[
            {
              key: "saleCode",
              label: "Kode Transaksi",
              render: (row) => (
                <button
                  type="button"
                  onClick={() => openDetail(row)}
                  className="rounded font-semibold text-teal-800 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  {row.saleCode}
                </button>
              ),
            },
            { key: "customer", label: "Pelanggan", render: (row) => row.customerName },
            { key: "total", label: "Total", align: "right", render: (row) => formatRupiah(row.total) },
            {
              key: "paid",
              label: "Sudah Bayar",
              align: "right",
              render: (row) => formatRupiah(row.paid),
            },
            {
              key: "remaining",
              label: "Sisa",
              align: "right",
              render: (row) => <span className="font-semibold">{formatRupiah(row.remaining)}</span>,
            },
            {
              key: "dueDate",
              label: "Jatuh Tempo",
              render: (row) => formatDateID(row.dueDate),
            },
            {
              key: "status",
              label: "Status",
              render: (row) => (
                <Badge tone={STATUS_TONE[row.status] ?? "slate"}>
                  {STATUS_LABEL[row.status] ?? row.status}
                </Badge>
              ),
            },
            {
              key: "action",
              label: "Aksi",
              align: "right",
              render: (row) => (
                <Button type="button" size="sm" variant="outline" onClick={() => openDetail(row)}>
                  Detail
                </Button>
              ),
            },
          ]}
          rows={items}
          loading={loading}
          rowKey={(row) => row.saleId}
          emptyTitle="Tidak ada piutang pada filter ini"
        />
      </Card>

      <Modal
        open={selected !== null}
        onClose={closeDetail}
        title={`Detail Piutang${selected?.saleCode ? ` — ${selected.saleCode}` : ""}`}
        width="max-w-2xl"
      >
        {detailLoading ? (
          <LoadingBlock label="Memuat detail piutang…" />
        ) : detailError ? (
          <ErrorBanner message={detailError} onRetry={() => selected && void loadDetail(selected.saleId, selected)} />
        ) : detail ? (
          <div className="space-y-5">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-[11px] font-semibold uppercase text-slate-500">Jenis</dt>
                <dd className="mt-0.5 font-medium text-slate-800">
                  {detail.kind === "customer" ? "Piutang pelanggan" : "Penjualan"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase text-slate-500">Kode transaksi</dt>
                <dd className="mt-0.5 font-medium text-slate-800">{detail.code}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase text-slate-500">Pelanggan</dt>
                <dd className="mt-0.5 font-medium text-slate-800">{detail.customerName}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase text-slate-500">Total</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-slate-800">{formatRupiah(detail.total)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase text-slate-500">Sudah bayar</dt>
                <dd className="mt-0.5 font-medium tabular-nums text-slate-800">{formatRupiah(detail.paid)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase text-slate-500">Sisa</dt>
                <dd className="mt-0.5 font-bold tabular-nums text-teal-800">{formatRupiah(detail.remaining)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase text-slate-500">Jatuh tempo</dt>
                <dd className="mt-0.5 font-medium text-slate-800">{formatDateID(detail.dueDate)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase text-slate-500">Status</dt>
                <dd className="mt-1">
                  <Badge tone={STATUS_TONE[detail.status] ?? "slate"}>
                    {STATUS_LABEL[detail.status] ?? detail.status}
                  </Badge>
                </dd>
              </div>
            </dl>

            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-800">Riwayat Pembayaran</h3>
              <div className="rounded-lg border border-slate-200">
                <DataTable<PaymentDto>
                  columns={[
                    {
                      key: "occurredAt",
                      label: "Tanggal",
                      render: (row) => formatDateID(row.occurredAt),
                    },
                    {
                      key: "amount",
                      label: "Jumlah",
                      align: "right",
                      render: (row) => formatRupiah(row.amount),
                    },
                    { key: "method", label: "Metode", render: (row) => row.method },
                    { key: "note", label: "Catatan", render: (row) => row.note ?? "—" },
                  ]}
                  rows={payments}
                  rowKey={(row, index) => `${row.id}-${index}`}
                  compact
                  emptyTitle="Belum ada riwayat pembayaran"
                />
              </div>
            </div>

            {canReceive ? (
              <form onSubmit={submitPayment} className="space-y-3 border-t border-slate-100 pt-4">
                <h3 className="text-sm font-bold text-slate-800">Catat Pembayaran</h3>
                {formError && <ErrorBanner message={formError} />}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field
                    label="Jumlah bayar"
                    required
                    hint={`Maksimal ${formatRupiah(remainingAmount)}`}
                    error={amountError}
                  >
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      value={amountInput}
                      onChange={(event) => {
                        setAmountInput(event.target.value);
                        if (amountError) setAmountError("");
                      }}
                      placeholder="0"
                      required
                    />
                  </Field>
                  <Select
                    label="Metode"
                    value={method}
                    onChange={(event) => setMethod(event.target.value as PaymentMethod)}
                  >
                    <option value="TUNAI">Tunai</option>
                    <option value="TRANSFER">Transfer</option>
                    <option value="QRIS">QRIS</option>
                  </Select>
                  <Input
                    label="Tanggal"
                    type="date"
                    value={occurredAt}
                    onChange={(event) => setOccurredAt(event.target.value)}
                  />
                  <Textarea
                    label="Catatan"
                    rows={2}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Opsional"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={closeDetail} disabled={saving}>
                    Tutup
                  </Button>
                  <Button type="submit" loading={saving} disabled={remainingAmount <= 0}>
                    Simpan Pembayaran
                  </Button>
                </div>
                {remainingAmount <= 0 && (
                  <p className="text-right text-xs text-slate-500">Piutang ini sudah lunas.</p>
                )}
              </form>
            ) : (
              <p className="border-t border-slate-100 pt-4 text-xs text-slate-500">
                Anda tidak memiliki izin untuk mencatat pembayaran.
              </p>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
