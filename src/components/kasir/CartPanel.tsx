"use client";

// Fokus utama kasir: daftar item keranjang besar, kontrol jumlah & satuan jelas.

import { Button } from "@/components/ui/Button";
import { formatNumber, formatRupiah } from "@/components/ui/format";
import { unitOptions } from "@/lib/pricing-client";
import { formatAngkaInput, parseAngkaInput } from "./rupiahInput";
import type { CartIssue, CartLine } from "./useCart";

export interface CartPanelProps {
  lines: CartLine[];
  issues: CartIssue[];
  subtotal: number;
  lineDiscount: number;
  globalDiscount: number;
  total: number;
  priceLoading: boolean;
  customerName?: string | null;
  onQtyChange: (key: string, qty: number) => void;
  onUnitChange: (key: string, unitCode: string) => void;
  onDiscountChange: (key: string, discount: number) => void;
  onRemove: (key: string) => void;
  onOpenProducts: () => void;
}

function TrashIcon() {
  return (
    <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5" />
    </svg>
  );
}

function sourceBadge(line: CartLine): { label: string; className: string } | null {
  if (line.price.source === "TIER") {
    return { label: "Harga grosir", className: "bg-blue-100 text-blue-800" };
  }
  if (line.price.source === "CUSTOMER") {
    return { label: "Harga pelanggan", className: "bg-violet-100 text-violet-800" };
  }
  return null;
}

function unitPriceNote(line: CartLine): string {
  if (line.price.source !== "TIER") {
    return `Harga berlaku: ${formatRupiah(line.price.priceAmount)} / ${line.unitCode.toLowerCase()}`;
  }
  const shownUnit = line.price.tierUnitCode || line.unitCode;
  const tier = line.product.priceTiers.find(
    (row) =>
      row.unitCode.toUpperCase() === shownUnit.toUpperCase() &&
      row.priceAmount === line.price.priceAmount
  );
  const minBase = tier ? tier.minQtyBase || tier.minQty * line.factor : 0;
  const suffix = minBase > 1 ? ` (min ${formatNumber(minBase)} ${line.product.baseUnit.code})` : "";
  return `${formatRupiah(line.price.priceAmount)} / ${shownUnit.toLowerCase()}${suffix}`;
}

export function CartPanel({
  lines,
  issues,
  total,
  priceLoading,
  customerName,
  onQtyChange,
  onUnitChange,
  onDiscountChange,
  onRemove,
  onOpenProducts,
}: CartPanelProps) {
  const issuesFor = (line: CartLine) =>
    issues.filter((issue: CartIssue) => issue.key.startsWith(`${line.key}-`));

  if (lines.length === 0) {
    return (
      <section className="flex min-h-[60vh] flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 bg-white px-6 text-center">
        <div aria-hidden className="mb-4 grid h-20 w-20 place-items-center rounded-2xl bg-blue-50 text-4xl text-blue-600">
          🛒
        </div>
        <h2 className="text-xl font-bold text-slate-900">Keranjang masih kosong</h2>
        <p className="mt-1 max-w-sm text-sm text-slate-600">
          Scan barcode atau buka Menu Produk untuk menambah barang pertama.
        </p>
        <Button type="button" size="lg" className="mt-5 min-w-52" onClick={onOpenProducts}>
          Menu Produk [F2]
        </Button>
      </section>
    );
  }

  return (
    <section aria-label="Item keranjang" className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-base font-extrabold tracking-tight text-slate-900">
          Item keranjang · {lines.length} baris
        </h2>
        {priceLoading && <span className="text-sm font-semibold text-blue-700">Mengecek harga…</span>}
      </div>

      <ul className="space-y-3">
        {lines.map((line) => {
          const badge = sourceBadge(line);
          const lineIssues = issuesFor(line);
          const outOfStock = line.product.stockBase <= 0 || line.qtyBase >= line.product.stockBase;
          return (
            <li
              key={line.key}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-extrabold tracking-tight text-slate-900">{line.product.name}</p>
                  <p className="mt-0.5 text-xs font-semibold uppercase tracking-wide text-slate-500">SKU {line.product.sku}</p>
                  <p className="mt-2 text-lg font-extrabold text-slate-900">
                    {formatRupiah(line.price.unitPrice)} / {line.product.baseUnit.code.toLowerCase()}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {badge && (
                      <span className={`inline-flex min-h-7 items-center rounded-full px-2.5 text-xs font-bold ${badge.className}`}>
                        {badge.label}
                      </span>
                    )}
                    <span className="text-sm font-semibold text-slate-700">{unitPriceNote(line)}</span>
                    <span className="text-sm font-bold text-blue-700">= {formatNumber(line.qtyBase)} {line.product.baseUnit.code}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(line.key)}
                  aria-label={`Hapus ${line.product.name}`}
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-slate-200 text-red-600 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                >
                  <TrashIcon />
                </button>
              </div>

              {lineIssues.length > 0 && (
                <ul className="mt-3 space-y-1.5" role="alert">
                  {lineIssues.map((issue) => (
                    <li key={issue.key} className="rounded-lg border-2 border-red-200 bg-red-50 px-3 py-2 text-sm font-bold text-red-800">
                      ⚠ {issue.message}
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-4 flex flex-wrap items-end gap-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onQtyChange(line.key, Math.max(1, line.qtyUnit - 1))}
                    disabled={line.qtyUnit <= 1}
                    aria-label={`Kurangi jumlah ${line.product.name}`}
                    className="h-10 w-10 rounded-xl border-2 border-slate-200 bg-white text-lg font-bold text-slate-800 hover:border-blue-500 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-40"
                  >
                    −
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    readOnly
                    value={line.qtyUnit}
                    aria-label={`Jumlah ${line.product.name}, hanya diubah dengan tombol plus dan minus`}
                    aria-readonly
                    title="Jumlah diubah memakai tombol − dan +"
                    className="h-10 w-14 rounded-xl border-2 border-slate-200 bg-slate-50 text-center text-base font-bold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => onQtyChange(line.key, line.qtyUnit + 1)}
                    disabled={outOfStock}
                    aria-label={`Tambah jumlah ${line.product.name}`}
                    className="h-10 w-10 rounded-xl border-2 border-blue-200 bg-blue-50 text-lg font-bold text-blue-700 hover:border-blue-500 hover:bg-blue-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-40"
                  >
                    +
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Satuan ${line.product.name}`}>
                  {unitOptions(line.product).map((option) => (
                    <button
                      key={option.code}
                      type="button"
                      aria-pressed={line.unitCode === option.code}
                      onClick={() => onUnitChange(line.key, option.code)}
                      className={`min-h-10 rounded-xl border-2 px-3 text-sm font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                        line.unitCode === option.code
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:border-blue-400"
                      }`}
                    >
                      {option.code}
                      {option.factor > 1 ? ` (${option.factor} pcs)` : ""}
                    </button>
                  ))}
                </div>

                <label className="block w-28">
                  <span className="mb-1 block text-xs font-bold text-slate-600">Diskon Rp</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatAngkaInput(line.discount)}
                    onChange={(event) => onDiscountChange(line.key, parseAngkaInput(event.target.value))}
                    aria-label={`Diskon ${line.product.name} dalam rupiah`}
                    className="h-10 w-full rounded-xl border-2 border-slate-200 px-2 text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
                  />
                </label>

                <div className="ml-auto rounded-xl bg-blue-50 px-4 py-2 text-right ring-1 ring-blue-100">
                  <p className="text-xs font-bold uppercase tracking-wide text-blue-700">Subtotal</p>
                  <p className="text-base font-bold tabular-nums text-blue-900">{formatRupiah(line.amount)}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {customerName && (
        <p className="px-1 text-sm font-semibold text-violet-700">
          Harga khusus untuk {customerName} sudah diterapkan.
        </p>
      )}
      <p className="px-1 text-sm text-slate-500">Total sementara: {formatRupiah(total)}</p>
    </section>
  );
}
