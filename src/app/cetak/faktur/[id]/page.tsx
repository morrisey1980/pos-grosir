"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { apiGet, errorMessage } from "@/lib/api/client";
import { formatDateID, formatRupiah } from "@/components/ui/format";

interface SaleItemDto {
  productName: string;
  unitCode: string;
  qtyUnit: number;
  qtyBase?: number;
  priceAmount: number;
  lineTotal?: number;
  total?: number;
}

interface SaleDetailDto {
  id: string;
  code: string;
  occurredAt: string;
  customer?: { name?: string | null; phone?: string | null; address?: string | null } | string | null;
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
  payments?: unknown[];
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
  if (typeof sale.customer === "string") return sale.customer || "Pelanggan Umum";
  return sale.customer?.name || sale.customerName || "Pelanggan Umum";
}

function customerPhone(sale: SaleDetailDto): string {
  if (typeof sale.customer === "string") return "-";
  return sale.customer?.phone || "-";
}

function customerAddress(sale: SaleDetailDto): string {
  if (typeof sale.customer === "string") return "-";
  return sale.customer?.address || "-";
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

export default function FakturPrintPage() {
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
    return <div className="p-6 text-sm text-slate-600">Memuat faktur...</div>;
  }

  if (error || !sale) {
    return (
      <div className="p-6">
        <div className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error || "Data faktur tidak ditemukan."}
        </div>
      </div>
    );
  }

  const discount = saleDiscount(sale);
  const grandTotal = saleGrandTotal(sale);
  const paid = salePaid(sale);
  const remaining = saleRemaining(sale);

  return (
    <div className="print-root bg-slate-100 p-4 print:bg-white print:p-0">
      <style>{`
        @page { size: A4; margin: 14mm; }
        @media print {
          body { background: white !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .no-print { display: none !important; }
          .print-root { padding: 0 !important; background: white !important; }
          .sheet { box-shadow: none !important; margin: 0 !important; max-width: none !important; }
        }
        .sheet { max-width: 210mm; margin: 0 auto; background: white; color: #0f172a; box-shadow: 0 1px 4px rgba(15,23,42,.12); padding: 14mm; font-family: Arial, sans-serif; font-size: 12px; line-height: 1.4; position: relative; }
        .watermark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; font-size: 64px; font-weight: 700; color: rgba(220, 38, 38, 0.12); transform: rotate(-28deg); letter-spacing: 4px; }
        .table { width: 100%; border-collapse: collapse; }
        .table th, .table td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: top; }
        .table th { background: #f8fafc; font-weight: 700; text-align: left; }
        .text-right { text-align: right; }
        .muted { color: #475569; }
      `}</style>

      <div className="no-print mb-4 flex max-w-[210mm] mx-auto items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-slate-800">Pratinjau Faktur</div>
          <div className="text-xs text-slate-500">{sale.code}</div>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          Cetak Faktur
        </button>
      </div>

      <div className="sheet">
        {(sale.printCount ?? 0) > 0 && <div className="watermark">CETAK ULANG</div>}

        <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: "2px solid #0f172a", paddingBottom: 12, marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: 0.5 }}>{store.name}</div>
            {store.address && <div className="muted" style={{ marginTop: 4, maxWidth: 320 }}>{store.address}</div>}
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 20, fontWeight: 700 }}>FAKTUR PENJUALAN</div>
            <div style={{ marginTop: 6 }}><span className="muted">Nomor:</span> <strong>{sale.code}</strong></div>
            <div><span className="muted">Tanggal:</span> {formatDateID(sale.occurredAt, true)}</div>
            <div><span className="muted">Status:</span> {sale.status}</div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
          <div style={{ border: "1px solid #cbd5e1", padding: 10 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Pelanggan</div>
            <div><span className="muted">Nama:</span> {customerName(sale)}</div>
            <div><span className="muted">Telepon:</span> {customerPhone(sale)}</div>
            <div><span className="muted">Alamat:</span> {customerAddress(sale)}</div>
          </div>
          <div style={{ border: "1px solid #cbd5e1", padding: 10 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Pembayaran</div>
            <div><span className="muted">Tipe:</span> {sale.paymentType || "-"}</div>
            <div><span className="muted">Dibayar:</span> {formatRupiah(paid)}</div>
            <div><span className="muted">Sisa:</span> {formatRupiah(remaining)}</div>
          </div>
        </div>

        <table className="table" aria-label="Daftar item faktur">
          <thead>
            <tr>
              <th style={{ width: 40 }}>No</th>
              <th>Produk</th>
              <th style={{ width: 80 }}>Satuan</th>
              <th style={{ width: 70 }} className="text-right">Qty</th>
              <th style={{ width: 110 }} className="text-right">Harga</th>
              <th style={{ width: 120 }} className="text-right">Jumlah</th>
            </tr>
          </thead>
          <tbody>
            {sale.items.map((item, index) => (
              <tr key={`${item.productName}-${index}`}>
                <td className="text-right">{index + 1}</td>
                <td>{item.productName}</td>
                <td>{item.unitCode}</td>
                <td className="text-right">{item.qtyUnit}</td>
                <td className="text-right">{formatRupiah(item.priceAmount)}</td>
                <td className="text-right">{formatRupiah(itemTotal(item))}</td>
              </tr>
            ))}
            {sale.items.length === 0 && (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", color: "#64748b", padding: 16 }}>Tidak ada item.</td>
              </tr>
            )}
          </tbody>
        </table>

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
          <table style={{ minWidth: 280, borderCollapse: "collapse" }}>
            <tbody>
              <tr>
                <td style={{ padding: "4px 8px" }} className="muted">Subtotal</td>
                <td style={{ padding: "4px 8px" }} className="text-right">{formatRupiah(sale.subtotal)}</td>
              </tr>
              <tr>
                <td style={{ padding: "4px 8px" }} className="muted">Diskon</td>
                <td style={{ padding: "4px 8px" }} className="text-right">{formatRupiah(discount)}</td>
              </tr>
              <tr>
                <td style={{ padding: "8px 8px", borderTop: "1px solid #0f172a", fontWeight: 700 }}>Total</td>
                <td style={{ padding: "8px 8px", borderTop: "1px solid #0f172a", fontWeight: 700 }} className="text-right">{formatRupiah(grandTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, marginTop: 36 }}>
          <div style={{ textAlign: "center" }}>
            <div className="muted">Penerima</div>
            <div style={{ height: 72 }} />
            <div style={{ borderTop: "1px solid #334155", paddingTop: 4 }}>( ............................ )</div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div className="muted">Hormat Kami</div>
            <div style={{ height: 72 }} />
            <div style={{ borderTop: "1px solid #334155", paddingTop: 4 }}>( ............................ )</div>
          </div>
        </div>

        <div style={{ marginTop: 24, borderTop: "1px dashed #94a3b8", paddingTop: 10, fontSize: 11 }} className="muted">
          Dokumen ini dicetak dari sistem POS Grosir. Simpan faktur sebagai bukti transaksi.
        </div>
      </div>
    </div>
  );
}
