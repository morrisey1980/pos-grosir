"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { apiGet, errorMessage } from "@/lib/api/client";
import { formatDateID, formatRupiah } from "@/components/ui/format";

interface SaleItemDto {
  productName: string;
  unitCode: string;
  qtyUnit: number;
  priceAmount: number;
  lineTotal?: number;
  total?: number;
}

interface SaleDetailDto {
  id: string;
  code: string;
  occurredAt: string;
  customer?: { name?: string | null } | string | null;
  customerName?: string | null;
  paymentType: string;
  subtotal: number;
  discount?: number;
  lineDiscount?: number;
  globalDiscount?: number;
  grandTotal?: number;
  total?: number;
  paid?: number;
  paidAmount?: number;
  remaining?: number;
  status: string;
  items: SaleItemDto[];
  printCount?: number;
}

interface SettingsResponse {
  values?: Record<string, string>;
  items?: { key: string; value: string }[];
}

function getStore(settings: SettingsResponse | null): { name: string; address: string } {
  const values = settings?.values ?? {};
  if (!Object.keys(values).length && settings?.items) {
    for (const item of settings.items) values[item.key] = item.value;
  }
  return {
    name: values.store_name?.trim() || "TOKO SAYA",
    address: values.store_address?.trim() || "",
  };
}

function customerName(sale: SaleDetailDto): string {
  if (typeof sale.customer === "string") return sale.customer || "Umum";
  return sale.customer?.name || sale.customerName || "Umum";
}

function saleDiscount(sale: SaleDetailDto): number {
  if (typeof sale.discount === "number") return sale.discount;
  return (sale.lineDiscount ?? 0) + (sale.globalDiscount ?? 0);
}

function saleGrandTotal(sale: SaleDetailDto): number {
  return sale.grandTotal ?? sale.total ?? 0;
}

function salePaid(sale: SaleDetailDto): number {
  return sale.paid ?? sale.paidAmount ?? 0;
}

function saleRemaining(sale: SaleDetailDto): number {
  if (typeof sale.remaining === "number") return sale.remaining;
  return Math.max(0, saleGrandTotal(sale) - salePaid(sale));
}

function itemTotal(item: SaleItemDto): number {
  return item.lineTotal ?? item.total ?? 0;
}

function padRight(text: string, len: number): string {
  return text.length >= len ? text.slice(0, len) : text + " ".repeat(len - text.length);
}

function padLeft(text: string, len: number): string {
  return text.length >= len ? text.slice(0, len) : " ".repeat(len - text.length) + text;
}

export default function StrukPrintPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : params?.id;

  const [sale, setSale] = useState<SaleDetailDto | null>(null);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      apiGet<SaleDetailDto>(`/api/sales/${encodeURIComponent(id)}`),
      apiGet<SettingsResponse>("/api/settings").catch(() => null),
    ])
      .then(([saleData, settingsData]) => {
        if (!active) return;
        setSale(saleData);
        setSettings(settingsData);
      })
      .catch((err: unknown) => {
        if (active) setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const store = useMemo(() => getStore(settings), [settings]);

  if (loading) {
    return <div className="p-4 text-xs font-mono text-slate-600">Memuat struk...</div>;
  }

  if (error || !sale) {
    return (
      <div className="p-4">
        <div className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700 font-mono">
          {error || "Data struk tidak ditemukan."}
        </div>
      </div>
    );
  }

  const discount = saleDiscount(sale);
  const grandTotal = saleGrandTotal(sale);
  const paid = salePaid(sale);
  const remaining = saleRemaining(sale);
  const line = "-".repeat(32);

  return (
    <div className="print-root bg-slate-100 min-h-screen p-4 print:bg-white print:p-0 print:min-h-0">
      <style>{`
        @page { size: 58mm auto; margin: 0; }
        @media print {
          html, body { width: 58mm; margin: 0 !important; padding: 0 !important; background: white !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .no-print { display: none !important; }
          .print-root { padding: 0 !important; background: white !important; min-height: 0 !important; }
          .receipt { width: 58mm !important; max-width: 58mm !important; margin: 0 !important; box-shadow: none !important; }
        }
        .receipt { width: 58mm; max-width: 58mm; margin: 0 auto; background: white; color: #000; padding: 3mm 2.5mm; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace; font-size: 10px; line-height: 1.35; box-shadow: 0 1px 4px rgba(15,23,42,.12); word-break: break-word; overflow: hidden; }
        .center { text-align: center; }
        .right { text-align: right; }
        .bold { font-weight: 700; }
        .row { display: flex; justify-content: space-between; gap: 6px; }
        .row > span:last-child { text-align: right; white-space: nowrap; }
        .hr { border: 0; border-top: 1px dashed #000; margin: 4px 0; }
        .item-name { white-space: normal; word-break: break-word; }
        .watermark { text-align: center; font-weight: 700; border: 1px solid #000; padding: 2px 0; margin: 4px 0; font-size: 10px; }
      `}</style>

      <div className="no-print mb-3 flex w-[58mm] mx-auto items-center justify-between gap-2">
        <div className="text-[11px] font-semibold text-slate-700">Pratinjau Struk</div>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-700"
        >
          Cetak
        </button>
      </div>

      <div className="receipt" role="document" aria-label="Struk penjualan">
        <div className="center bold" style={{ fontSize: 12 }}>{store.name}</div>
        {store.address && <div className="center">{store.address}</div>}
        <hr className="hr" />
        <div className="row"><span>No</span><span>{sale.code}</span></div>
        <div className="row"><span>Tgl</span><span>{formatDateID(sale.occurredAt, true)}</span></div>
        <div className="row"><span>Plg</span><span>{customerName(sale)}</span></div>
        <div className="row"><span>Bayar</span><span>{sale.paymentType || "-"}</span></div>
        {(sale.printCount ?? 0) > 0 && <div className="watermark">CETAK ULANG</div>}
        <hr className="hr" />

        {sale.items.map((item, index) => (
          <div key={`${item.productName}-${index}`} style={{ marginBottom: 4 }}>
            <div className="item-name">{item.productName}</div>
            <div className="row">
              <span>{item.qtyUnit} {item.unitCode} x {formatRupiah(item.priceAmount)}</span>
              <span>{formatRupiah(itemTotal(item))}</span>
            </div>
          </div>
        ))}
        {sale.items.length === 0 && <div className="center">Tidak ada item</div>}

        <hr className="hr" />
        <div className="row"><span>Subtotal</span><span>{formatRupiah(sale.subtotal)}</span></div>
        <div className="row"><span>Diskon</span><span>{formatRupiah(discount)}</span></div>
        <div className="row bold"><span>TOTAL</span><span>{formatRupiah(grandTotal)}</span></div>
        <div className="row"><span>Dibayar</span><span>{formatRupiah(paid)}</span></div>
        <div className="row"><span>Sisa</span><span>{formatRupiah(remaining)}</span></div>
        <hr className="hr" />
        <div className="center">Terima kasih</div>
        <div className="center">Barang yang sudah dibeli</div>
        <div className="center">tidak dapat dikembalikan</div>
        <div className="center" style={{ marginTop: 4, fontSize: 9 }}>{line.slice(0, 24)}</div>
      </div>
    </div>
  );
}
