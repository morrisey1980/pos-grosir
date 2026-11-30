"use client";

// Struk sukses — sengaja hanya memakai data yang aman untuk dicetak.

import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { formatDateID, formatNumber, formatRupiah } from "@/components/ui/format";

export interface ReceiptLine {
  name: string;
  qtyUnit: number;
  unitCode: string;
  qtyBase: number;
  baseUnit: string;
  subtotal: number;
}

export interface ReceiptData {
  id: string;
  code: string;
  occurredAt: string;
  cashier: string;
  items: ReceiptLine[];
  total: number;
  methodLabel: string;
  paymentType: "TUNAI" | "TEMPO";
  cashReceived?: number;
  change?: number;
  debt?: number;
  customerName?: string | null;
  dueDate?: string | null;
  note?: string;
  pending: boolean;
}

export interface ReceiptProps {
  data: ReceiptData;
  storeName: string;
  storeAddress?: string;
  thermalWidth: 58 | 80;
  onNew: () => void;
}

export function Receipt({ data, storeName, storeAddress, thermalWidth, onNew }: ReceiptProps) {
  return (
    <section
      className={`receipt-print mx-auto w-full ${thermalWidth === 80 ? "receipt-80" : "receipt-58"} rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7`}
      aria-labelledby="receipt-title"
    >
      <div className="text-center">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-600">Transaksi selesai</p>
        <h2 id="receipt-title" className="mt-1 text-2xl font-extrabold text-slate-900">
          {storeName}
        </h2>
        {storeAddress && <p className="mt-1 text-sm text-slate-600">{storeAddress}</p>}
        <p className="mt-1 text-sm text-slate-600">{formatDateID(data.occurredAt, true)}</p>
        <p className="mt-1 text-sm font-bold text-slate-900">{data.code}</p>
        <p className="text-sm text-slate-600">Kasir: {data.cashier}</p>
      </div>

      <div className="my-4 border-t border-dashed border-slate-300" />

      <ul className="space-y-2 text-sm">
        {data.items.map((item, index) => (
          <li key={`${index}-${item.name}`} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-bold text-slate-900">{item.name}</p>
              <p className="text-slate-600">
                {formatNumber(item.qtyUnit)} {item.unitCode} = {formatNumber(item.qtyBase)} {item.baseUnit}
              </p>
            </div>
            <p className="shrink-0 font-bold tabular-nums text-slate-900">{formatRupiah(item.subtotal)}</p>
          </li>
        ))}
      </ul>

      <div className="my-4 border-t border-dashed border-slate-300" />

      <dl className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-slate-600">Metode</dt>
          <dd className="font-bold text-slate-900">{data.methodLabel}</dd>
        </div>
        {data.customerName && (
          <div className="flex justify-between gap-3">
            <dt className="text-slate-600">Pelanggan</dt>
            <dd className="font-bold text-slate-900">{data.customerName}</dd>
          </div>
        )}
        {data.paymentType === "TUNAI" && data.cashReceived !== undefined && (
          <>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-600">Uang diterima</dt>
              <dd className="font-bold tabular-nums text-slate-900">{formatRupiah(data.cashReceived)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-600">Kembalian</dt>
              <dd className="font-bold tabular-nums text-emerald-700">{formatRupiah(data.change ?? 0)}</dd>
            </div>
          </>
        )}
        {data.paymentType === "TEMPO" && (
          <>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-600">Jatuh tempo</dt>
              <dd className="font-bold text-slate-900">{formatDateID(data.dueDate)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-600">Sisa piutang</dt>
              <dd className="font-bold tabular-nums text-amber-700">{formatRupiah(data.debt ?? 0)}</dd>
            </div>
          </>
        )}
        {data.note && (
          <div className="flex justify-between gap-3">
            <dt className="text-slate-600">Catatan</dt>
            <dd className="max-w-[60%] text-right font-semibold text-slate-900">{data.note}</dd>
          </div>
        )}
      </dl>

      <div className="my-4 border-t-2 border-slate-900" />

      <div className="flex items-end justify-between gap-3">
        <span className="text-sm font-bold uppercase tracking-wide text-slate-700">Total</span>
        <span className="text-3xl font-extrabold tabular-nums text-blue-900">{formatRupiah(data.total)}</span>
      </div>

      {data.pending && (
        <p className="mt-3 rounded-lg bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">
          Tersimpan di antrean — akan dikirim saat online.
        </p>
      )}

      <p className="mt-6 text-center text-sm font-semibold text-slate-600">Terima kasih telah berbelanja 🙏</p>

      <div className="no-print mt-6 grid gap-2 sm:grid-cols-3">
        <Button type="button" size="lg" onClick={() => window.print()} className="min-h-12">
          Cetak / Print
        </Button>
        <Link
          href={`/cetak/faktur/${data.id}`}
          className="inline-flex min-h-12 items-center justify-center rounded-lg border border-slate-300 px-4 text-base font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          Faktur PDF
        </Link>
        <Button type="button" size="lg" variant="outline" onClick={onNew} className="min-h-12">
          Transaksi Baru
        </Button>
      </div>
    </section>
  );
}
