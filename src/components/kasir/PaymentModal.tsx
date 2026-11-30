"use client";

// Modal pembayaran cart-centric: TUNAI / QRIS / TRANSFER / TEMPO.

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { formatNumber, formatRupiah } from "@/components/ui/format";
import { apiGet, errorMessage, query as buildQuery } from "@/lib/api/client";
import { cacheMaster, idbGetAll } from "@/hooks/idb";
import type { Role } from "@/lib/permissions";
import type { CustomerDto } from "@/types/api";
import type { PaymentMethod, PaymentType } from "./PaymentPanel";
import { creditAvailableOf } from "./PaymentPanel";
import { formatAngkaInput, parseAngkaInput } from "./rupiahInput";

type ModalMethod = "CASH" | "QRIS" | "TRANSFER" | "TEMPO";
type DpMethod = Extract<PaymentMethod, "TUNAI" | "QRIS" | "TRANSFER">;

export interface PaymentSelection {
  paymentType: PaymentType;
  method: PaymentMethod;
  amount: number;
  note: string;
  label: string;
  cashReceived?: number;
  change?: number;
  debt?: number;
  dueDate?: string | null;
  customer: CustomerDto | null;
}

interface ListData<T> {
  items: T[];
}

function isListData<T>(value: unknown): value is ListData<T> {
  return !!value && typeof value === "object" && Array.isArray((value as ListData<T>).items);
}

function matchesCustomer(customer: CustomerDto, term: string): boolean {
  const needle = term.toLowerCase();
  return [customer.name, customer.code, customer.phone ?? ""].some((value) =>
    value.toLowerCase().includes(needle)
  );
}

function dueDateFromDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + Math.max(0, days));
  const jakarta = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return jakarta.toISOString().slice(0, 10);
}

const METHODS: { id: ModalMethod; title: string; hint: string; glyph: string }[] = [
  { id: "CASH", title: "TUNAI", hint: "Hitung kembalian", glyph: "💵" },
  { id: "QRIS", title: "QRIS", hint: "Tunjukkan QR", glyph: "▦" },
  { id: "TRANSFER", title: "TRANSFER BANK", hint: "Bank / e-wallet", glyph: "↗" },
  { id: "TEMPO", title: "TEMPO / PIUTANG", hint: "Pelanggan tetap", glyph: "◷" },
];

const QUICK_CASH = [10_000, 20_000, 50_000, 100_000];

export interface PaymentModalProps {
  open: boolean;
  total: number;
  online: boolean;
  role: Role | null;
  /** Pelanggan yang sudah dipilih di keranjang; dipakai untuk semua metode bayar. */
  customer?: CustomerDto | null;
  onClose: () => void;
  onCustomerChange?: (customer: CustomerDto | null) => void;
  onSubmit: (selection: PaymentSelection) => void;
}

export function PaymentModal({
  open,
  total,
  online,
  role,
  customer,
  onClose,
  onCustomerChange,
  onSubmit,
}: PaymentModalProps) {
  const [method, setMethod] = useState<ModalMethod>("CASH");
  const [cashReceived, setCashReceived] = useState(total);
  const [note, setNote] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerDto | null>(null);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customers, setCustomers] = useState<CustomerDto[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [dueDate, setDueDate] = useState(() => dueDateFromDays(0));
  const [dp, setDp] = useState(0);
  const [dpMethod, setDpMethod] = useState<DpMethod>("TUNAI");
  const customerInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMethod("CASH");
    setCashReceived(total);
    setNote("");
    setCustomerQuery("");
    setCustomers([]);
    setDueDate(dueDateFromDays(0));
    setDp(0);
    setDpMethod("TUNAI");
  }, [open, total]);

  // Pelanggan dari keranjang tetap terbawa ke modal (semua metode bayar).
  useEffect(() => {
    if (!open) return;
    setSelectedCustomer(customer ?? null);
  }, [open, customer]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || method !== "TEMPO" || !selectedCustomer) return;
    setDueDate(dueDateFromDays(selectedCustomer.limitTempo));
  }, [open, method, selectedCustomer]);

  useEffect(() => {
    if (!open || method !== "TEMPO") return;

    let cancelled = false;
    const term = customerQuery.trim();
    const timer = window.setTimeout(() => {
      void (async () => {
        setLoadingCustomers(true);
        try {
          if (!online) {
            const cached = await idbGetAll<CustomerDto>("customers").catch(() => [] as CustomerDto[]);
            if (!cancelled) setCustomers(cached.filter((item) => matchesCustomer(item, term)).slice(0, 30));
            return;
          }
          const data = await apiGet<unknown>(
            `/api/customers${buildQuery({ pageSize: 50, search: term })}`
          );
          if (!isListData<CustomerDto>(data)) throw new Error("Format data pelanggan tidak dikenali");
          if (!cancelled) {
            setCustomers(data.items);
            await cacheMaster({ customers: data.items }, role ?? "KASIR").catch(() => undefined);
          }
        } catch {
          const cached = await idbGetAll<CustomerDto>("customers").catch(() => [] as CustomerDto[]);
          if (!cancelled) setCustomers(cached.filter((item) => matchesCustomer(item, term)).slice(0, 30));
        } finally {
          if (!cancelled) setLoadingCustomers(false);
        }
      })();
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, method, customerQuery, online, role]);

  const change = Math.max(0, cashReceived - total);
  const tempoDebt = Math.max(0, total - dp);
  const available = selectedCustomer ? creditAvailableOf(selectedCustomer) : 0;

  const tempoIssue = useMemo(() => {
    if (!selectedCustomer) return "Pilih pelanggan untuk transaksi tempo.";
    if (selectedCustomer.limitPiutang <= 0 || selectedCustomer.limitTempo <= 0) {
      return `${selectedCustomer.name} belum memiliki plafon/tempo piutang.`;
    }
    if (tempoDebt > available) {
      return `Sisa limit ${formatRupiah(available)} lebih kecil dari piutang ${formatRupiah(tempoDebt)}.`;
    }
    if (!dueDate) return "Tanggal jatuh tempo wajib diisi.";
    return null;
  }, [selectedCustomer, tempoDebt, available, dueDate]);

  const cashIssue = cashReceived < total ? `Uang diterima kurang ${formatRupiah(total - cashReceived)}.` : null;
  const canConfirm =
    method === "CASH" ? !cashIssue : method === "TEMPO" ? !tempoIssue : true;

  if (!open) return null;

  function confirm(): void {
    if (!canConfirm) return;
    const label = METHODS.find((item) => item.id === method)?.title ?? "TUNAI";
    if (method === "CASH") {
      onSubmit({
        paymentType: "TUNAI",
        method: "TUNAI",
        amount: cashReceived,
        note: "",
        label,
        cashReceived,
        change,
        customer: selectedCustomer,
      });
      return;
    }
    if (method === "QRIS" || method === "TRANSFER") {
      onSubmit({
        paymentType: "TUNAI",
        method: method,
        amount: total,
        note: note.trim(),
        label,
        customer: selectedCustomer,
      });
      return;
    }
    onSubmit({
      paymentType: "TEMPO",
      method: dpMethod,
      amount: dp,
      note: note.trim(),
      label,
      debt: tempoDebt,
      dueDate,
      customer: selectedCustomer,
    });
  }

  return (
    <div
      className="no-print fixed inset-0 z-[80] flex items-end justify-center bg-slate-900/60 p-0 sm:items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-modal-title"
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-6">
          <div>
            <h2 id="payment-modal-title" className="text-lg font-bold text-slate-900">
              Pembayaran
            </h2>
            <p className="text-sm text-slate-600">Total tagihan {formatRupiah(total)}</p>
          </div>
          <Button type="button" variant="outline" onClick={onClose} aria-label="Tutup pembayaran">
            Tutup
          </Button>
        </div>

        <div className="overflow-y-auto px-4 py-4 sm:px-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {METHODS.map((item) => {
              const active = method === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMethod(item.id)}
                  className={`flex min-h-28 flex-col items-start gap-2 rounded-2xl border-2 p-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
                    active ? "border-blue-600 bg-blue-50" : "border-slate-200 bg-white hover:border-blue-300"
                  }`}
                >
                  <span aria-hidden className="text-2xl">{item.glyph}</span>
                  <span className="text-base font-extrabold text-slate-900">{item.title}</span>
                  <span className="text-sm text-slate-600">{item.hint}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-5 rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200">
            {method === "CASH" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label>
                  <span className="mb-1 block text-sm font-bold text-slate-800">Uang diterima</span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={formatAngkaInput(cashReceived)}
                    onChange={(event) => setCashReceived(parseAngkaInput(event.target.value))}
                    aria-label="Uang diterima dalam rupiah"
                    className="min-h-14 text-base font-bold text-blue-900"
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    {QUICK_CASH.map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        onClick={() => setCashReceived(amount)}
                        className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 hover:border-blue-500 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        {formatRupiah(amount)}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setCashReceived(total)}
                      className="min-h-11 rounded-lg border border-blue-300 bg-blue-100 px-3 text-sm font-bold text-blue-800 hover:bg-blue-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      Pas / Uang pas
                    </button>
                  </div>
                </label>
                <div className="rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
                  <p className="text-sm font-bold text-emerald-900">KEMBALIAN</p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-emerald-700">
                    {formatRupiah(change)}
                  </p>
                </div>
                {cashIssue && <p className="text-sm font-bold text-red-700 sm:col-span-2" role="alert">{cashIssue}</p>}
              </div>
            )}

            {method === "QRIS" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-sm text-slate-600">Total yang harus dibayar</p>
                  <p className="text-xl font-bold text-blue-900">{formatRupiah(total)}</p>
                  <p className="mt-2 rounded-lg bg-blue-100 p-3 text-sm font-bold text-blue-900">
                    Tunjukkan QR ke pelanggan. Pembayaran dicatat manual oleh kasir.
                  </p>
                </div>
                <label>
                  <span className="mb-1 block text-sm font-bold text-slate-800">Catatan / referensi (opsional)</span>
                  <Input
                    type="text"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Contoh: QRIS-12345"
                    className="min-h-12"
                  />
                </label>
              </div>
            )}

            {method === "TRANSFER" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-sm text-slate-600">Total yang harus ditransfer</p>
                  <p className="text-xl font-bold text-blue-900">{formatRupiah(total)}</p>
                </div>
                <label>
                  <span className="mb-1 block text-sm font-bold text-slate-800">Bank / referensi (opsional)</span>
                  <Input
                    type="text"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Contoh: BCA TRF-98765"
                    className="min-h-12"
                  />
                </label>
              </div>
            )}

            {method === "TEMPO" && (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="tempo-customer" className="mb-1 block text-sm font-bold text-slate-800">
                      Pelanggan <span className="text-red-600">*</span>
                    </label>
                    <Input
                      id="tempo-customer"
                      ref={customerInputRef}
                      type="search"
                      value={customerQuery}
                      onChange={(event) => setCustomerQuery(event.target.value)}
                      placeholder="Cari nama / kode pelanggan"
                      className="min-h-12"
                    />
                    {selectedCustomer && (
                      <div className="mt-2 rounded-lg border border-blue-200 bg-white p-3">
                        <p className="text-sm font-bold text-slate-900">{selectedCustomer.name}</p>
                        <p className="text-sm text-slate-600">
                          Sisa limit {formatRupiah(available)} · tempo {selectedCustomer.limitTempo} hari
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCustomer(null);
                            onCustomerChange?.(null);
                          }}
                          className="mt-1 min-h-10 text-sm font-bold text-blue-700 underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        >
                          Ganti pelanggan
                        </button>
                      </div>
                    )}
                    {!selectedCustomer && (
                      <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto" aria-live="polite">
                        {loadingCustomers ? (
                          <li className="text-sm text-slate-600">Mencari pelanggan…</li>
                        ) : customers.length === 0 ? (
                          <li className="text-sm text-slate-600">Ketik nama/kode untuk mencari.</li>
                        ) : (
                          customers.map((item) => (
                            <li key={item.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedCustomer(item);
                                  onCustomerChange?.(item);
                                  setCustomerQuery("");
                                }}
                                className="min-h-11 w-full rounded-lg border border-slate-200 bg-white px-2 text-left text-sm font-semibold hover:border-blue-400 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                              >
                                {item.name} · sisa {formatRupiah(creditAvailableOf(item))}
                              </button>
                            </li>
                          ))
                        )}
                      </ul>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label>
                      <span className="mb-1 block text-sm font-bold text-slate-800">Jatuh tempo</span>
                      <Input
                        type="date"
                        value={dueDate}
                        onChange={(event) => setDueDate(event.target.value)}
                        className="min-h-12"
                      />
                    </label>
                    <label>
                      <span className="mb-1 block text-sm font-bold text-slate-800">DP (opsional)</span>
                      <Input
                        type="text"
                        inputMode="numeric"
                        value={formatAngkaInput(dp)}
                        onChange={(event) => setDp(parseAngkaInput(event.target.value))}
                        aria-label="Pembayaran awal dalam rupiah"
                        className="min-h-12"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-700">Metode DP:</span>
                  {(["TUNAI", "TRANSFER", "QRIS"] as DpMethod[]).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setDpMethod(item)}
                      aria-pressed={dpMethod === item}
                      className={`min-h-11 rounded-lg border-2 px-3 text-sm font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                        dpMethod === item ? "border-blue-600 bg-blue-50 text-blue-800" : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>

                <label className="block">
                  <span className="mb-1 block text-sm font-bold text-slate-800">Catatan (opsional)</span>
                  <Input
                    type="text"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Contoh: PO-123 / janji bayar"
                    className="min-h-12"
                  />
                </label>

                <div className="grid gap-2 rounded-xl bg-white p-3 text-sm ring-1 ring-slate-200 sm:grid-cols-3">
                  <p>Total: <strong>{formatRupiah(total)}</strong></p>
                  <p>DP: <strong>{formatRupiah(dp)}</strong></p>
                  <p>Sisa piutang: <strong className="text-amber-700">{formatRupiah(tempoDebt)}</strong></p>
                </div>
                {tempoIssue && <p className="text-sm font-bold text-red-700" role="alert">{tempoIssue}</p>}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-3 sm:px-6">
          <p className="min-w-0 truncate text-sm text-slate-600">
            {selectedCustomer
              ? `Pelanggan: ${selectedCustomer.name}${method === "TEMPO" ? ` · ${formatNumber(selectedCustomer.limitTempo)} hari` : ""}`
              : "Pilih metode lalu konfirmasi."}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="lg" variant="outline" onClick={onClose}>
              Batal
            </Button>
            <Button type="button" size="lg" disabled={!canConfirm} onClick={confirm} className="min-w-44 bg-blue-700 hover:bg-blue-800 focus-visible:ring-blue-600">
              Konfirmasi Bayar
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
