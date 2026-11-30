"use client";

// Langkah 1 wizard kasir: scan/cari → kartu item ringkas → Tambah ke Pesanan.

import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { formatNumber, formatRupiah } from "@/components/ui/format";
import type { BarcodeScanner } from "@/hooks/useBarcodeScanner";
import type { ClientPrice, UnitOption } from "@/lib/pricing-client";
import type { ProductDto } from "@/types/api";
import { parseAngkaInput } from "./rupiahInput";

export interface ItemDraft {
  product: ProductDto;
  qtyUnit: number;
  unitCode: string;
}

export interface ItemDetailValidation {
  option: UnitOption;
  qtyBase: number;
  amount: number;
  issues: string[];
  canAdd: boolean;
}

export interface ProductPickerProps {
  query: string;
  onQueryChange: (value: string) => void;
  products: ProductDto[];
  loading: boolean;
  error: string | null;
  scanError: string | null;
  offline: boolean;
  fromCache: boolean;
  scanner: BarcodeScanner;
  itemCount: number;
  total: number;
  selected: ItemDraft | null;
  unitOptions: UnitOption[];
  priceMap: Record<string, ClientPrice>;
  detailLoading: boolean;
  detailError: string | null;
  detailValidation: ItemDetailValidation | null;
  onOpen: (product: ProductDto) => void;
  onQtyChange: (qtyUnit: number) => void;
  onUnitChange: (unitCode: string) => void;
  onAdd: () => void;
  onCancel: () => void;
}

function Chip({ tone, children }: { tone: "green" | "amber" | "red" | "slate"; children: ReactNode }) {
  const tones = {
    green: "bg-emerald-100 text-emerald-800",
    amber: "bg-amber-100 text-amber-900",
    red: "bg-red-100 text-red-800",
    slate: "bg-slate-100 text-slate-700",
  } as const;
  return (
    <span className={`inline-flex min-h-8 items-center rounded-full px-3 text-sm font-semibold ${tones[tone]}`}>
      {children}
    </span>
  );
}

function ScanIcon() {
  return (
    <svg
      aria-hidden
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16" />
    </svg>
  );
}

function lowestPrice(product: ProductDto): number {
  const prices = product.priceTiers.filter((tier) => tier.priceAmount > 0).map((tier) => tier.priceAmount);
  return prices.length > 0 ? Math.min(...prices) : 0;
}

export function ProductPicker({
  query,
  onQueryChange,
  products,
  loading,
  error,
  scanError,
  offline,
  fromCache,
  scanner,
  itemCount,
  total,
  selected,
  unitOptions,
  priceMap,
  detailLoading,
  detailError,
  detailValidation,
  onOpen,
  onQtyChange,
  onUnitChange,
  onAdd,
  onCancel,
}: ProductPickerProps) {
  const visible = selected ? [] : products.slice(0, 6);

  return (
    <section className="space-y-3" aria-label="Scan dan pilih barang">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="product-search" className="text-base font-bold text-slate-900">
            Scan barcode atau ketik nama/SKU
          </label>
          <div className="flex flex-wrap gap-2">
            <Chip tone={offline ? "red" : "green"}>{offline ? "Offline" : "Online"}</Chip>
            {fromCache && <Chip tone="slate">Cache</Chip>}
          </div>
        </div>

        <div className="relative mt-2">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-teal-700">
            <ScanIcon />
          </span>
          <input
            id="product-search"
            ref={scanner.inputRef}
            type="text"
            value={scanner.value}
            onChange={(event) => {
              onQueryChange(event.target.value);
              scanner.onChange(event);
            }}
            onKeyDown={scanner.onKeyDown}
            autoComplete="off"
            autoFocus
            placeholder="Contoh: MIE-001 atau 8992387001"
            className="min-h-16 w-full rounded-xl border-2 border-slate-300 bg-white pl-14 pr-28 text-lg text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-4 focus:ring-teal-100"
          />
          <button
            type="button"
            onClick={() => {
              if (scanner.value.trim()) onQueryChange(scanner.value);
              scanner.focus();
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 min-h-11 rounded-lg bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
          >
            Cari
          </button>
        </div>

        {(error || scanError) && (
          <div className="mt-3 rounded-xl border-2 border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800" role="alert">
            {error || scanError}
          </div>
        )}
      </div>

      {selected && detailValidation ? (
        <section
          className="rounded-2xl border-2 border-teal-300 bg-white p-4 shadow-sm sm:p-5"
          aria-labelledby="quick-item-title"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="quick-item-title" className="text-lg font-bold text-slate-900">
                {selected.product.name}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                SKU {selected.product.sku}
                {selected.product.barcode ? ` · ${selected.product.barcode}` : ""} · stok{" "}
                <strong>{formatNumber(selected.product.stockBase)} {selected.product.baseUnit.code}</strong>
              </p>
            </div>
            <Button type="button" size="lg" variant="outline" onClick={onCancel}>
              Batal
            </Button>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,9rem)_1fr]">
            <label className="block">
              <span className="mb-1 block text-sm font-bold text-slate-800">Jumlah</span>
              <input
                type="text"
                inputMode="numeric"
                min={1}
                value={selected.qtyUnit}
                onChange={(event) => onQtyChange(Math.max(1, parseAngkaInput(event.target.value)))}
                aria-label={`Jumlah ${selected.product.name}`}
                className="min-h-14 w-full rounded-xl border-2 border-slate-300 px-4 text-lg font-bold text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-4 focus:ring-teal-100"
              />
            </label>

            <fieldset>
              <legend className="mb-1 text-sm font-bold text-slate-800">Satuan</legend>
              <div className="flex flex-wrap gap-2">
                {unitOptions.map((option) => {
                  const price = priceMap[option.code];
                  const checked = selected.unitCode === option.code;
                  return (
                    <label
                      key={option.code}
                      className={[
                        "inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border-2 px-3 text-sm font-bold",
                        "focus-within:ring-2 focus-within:ring-teal-600 focus-within:ring-offset-2",
                        checked ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-200 bg-white text-slate-700",
                      ].join(" ")}
                    >
                      <input
                        type="radio"
                        name="quick-unit"
                        checked={checked}
                        onChange={() => onUnitChange(option.code)}
                        className="h-5 w-5 accent-teal-700"
                      />
                      <span>
                        {option.code}
                        <span className="ml-1 font-semibold text-slate-600">
                          {price ? formatRupiah(price.priceAmount) : "…"}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </div>

          <div className="mt-4 rounded-xl bg-teal-50 p-3 ring-1 ring-teal-200" aria-live="polite">
            <p className="text-sm font-bold text-teal-900">
              {formatRupiah(priceMap[selected.unitCode]?.priceAmount ?? 0)} / {selected.unitCode.toLowerCase()}
              {detailLoading ? " · memperbarui…" : ""}
            </p>
            <p className="mt-1 text-xl font-bold text-slate-900">
              Yang harus dibayar untuk item ini: {formatRupiah(detailValidation.amount)}
            </p>
            <p className="mt-1 text-sm text-slate-700">
              {formatNumber(selected.qtyUnit)} {selected.unitCode} × {formatNumber(detailValidation.qtyBase)}{" "}
              {selected.product.baseUnit.code}
            </p>
          </div>

          {detailError && (
            <p className="mt-2 text-sm font-semibold text-amber-800" role="status">
              {detailError} — memakai harga dari perangkat.
            </p>
          )}

          {detailValidation.issues.length > 0 && (
            <ul className="mt-3 space-y-2" role="alert">
              {detailValidation.issues.map((issue) => (
                <li
                  key={issue}
                  className="rounded-xl border-2 border-red-200 bg-red-50 p-3 text-sm font-bold text-red-800"
                >
                  {issue}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 flex justify-end">
            <Button
              type="button"
              size="lg"
              className="min-w-44"
              disabled={!detailValidation.canAdd}
              onClick={onAdd}
            >
              Tambah
            </Button>
          </div>
        </section>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-live="polite">
          {loading ? (
            <div className="space-y-2" role="status">
              {[0, 1, 2].map((index) => (
                <div key={index} className="h-16 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-600">
              {query ? "Produk tidak ditemukan." : "Scan atau ketik nama/SKU untuk mulai."}
            </p>
          ) : (
            <>
              <ul className="divide-y divide-slate-100">
                {visible.map((product) => {
                  const stockTone =
                    product.stockBase <= 0 ? "red" : product.stockBase <= product.minStock ? "amber" : "green";
                  return (
                    <li key={product.id}>
                      <button
                        type="button"
                        onClick={() => onOpen(product)}
                        className="flex min-h-16 w-full items-center justify-between gap-3 rounded-lg px-2 text-left hover:bg-teal-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                        aria-label={`Pilih ${product.name}`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-base font-bold text-slate-900">{product.name}</span>
                          <span className="block truncate text-sm text-slate-600">
                            {product.sku} · stok {formatNumber(product.stockBase)} {product.baseUnit.code}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-sm font-bold text-teal-800">
                            {lowestPrice(product) > 0 ? formatRupiah(lowestPrice(product)) : "—"}
                          </span>
                          <Chip tone={stockTone}>Pilih</Chip>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {products.length > visible.length && (
                <p className="mt-3 text-sm text-slate-600">
                  Menampilkan {visible.length} dari {products.length} hasil.
                </p>
              )}
            </>
          )}
        </div>
      )}

      <p className="px-1 text-sm font-semibold text-slate-700">
        Keranjang: {itemCount} item · {formatRupiah(total)}
      </p>
    </section>
  );
}
