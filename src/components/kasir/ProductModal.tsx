"use client";

// Laci "Menu Produk [F2]" — daftar produk, cari, lalu klik untuk masuk keranjang.

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { formatNumber, formatRupiah } from "@/components/ui/format";
import { apiGet, errorMessage, query as buildQuery } from "@/lib/api/client";
import { cacheSearchResults, idbGetAll } from "@/hooks/idb";
import type { Role } from "@/lib/permissions";
import type { ProductDto } from "@/types/api";

interface ListData<T> {
  items: T[];
}

function isListData<T>(value: unknown): value is ListData<T> {
  return !!value && typeof value === "object" && Array.isArray((value as ListData<T>).items);
}

function isProduct(value: unknown): value is ProductDto {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as ProductDto).id === "string" &&
    typeof (value as ProductDto).name === "string"
  );
}

function lowestPrice(product: ProductDto): number {
  const prices = product.priceTiers
    .filter((tier) => tier.priceAmount > 0)
    .map((tier) => tier.priceAmount);
  return prices.length > 0 ? Math.min(...prices) : 0;
}

export interface ProductModalProps {
  open: boolean;
  initialQuery: string;
  online: boolean;
  role: Role | null;
  onClose: () => void;
  onAdd: (product: ProductDto) => void;
}

export function ProductModal({
  open,
  initialQuery,
  online,
  role,
  onClose,
  onAdd,
}: ProductModalProps) {
  const [search, setSearch] = useState("");
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setSearch(initialQuery);
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    const term = search.trim();
    const timer = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        setError(null);
        try {
          if (!online) {
            const cached = await idbGetAll<ProductDto>("products").catch(() => [] as ProductDto[]);
            if (!cancelled) {
              setProducts(cached.filter(isProduct));
              setFromCache(true);
            }
            return;
          }

          const data = await apiGet<unknown>(`/api/products${buildQuery({ pageSize: 100, search: term })}`);
          if (!isListData<ProductDto>(data)) throw new Error("Format data produk tidak dikenali");
          if (!cancelled) {
            setProducts(data.items.filter(isProduct));
            setFromCache(false);
            if (role) await cacheSearchResults(data.items, role).catch(() => undefined);
          }
        } catch (cause) {
          const cached = await idbGetAll<ProductDto>("products").catch(() => [] as ProductDto[]);
          if (!cancelled) {
            setProducts(cached.filter(isProduct));
            setFromCache(true);
            setError(`${errorMessage(cause)} — menampilkan cache lokal.`);
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, search, online, role]);

  const visible = useMemo(() => products.slice(0, 60), [products]);

  if (!open) return null;

  return (
    <div
      className="no-print fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-modal-title"
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-6">
          <div>
            <h2 id="product-modal-title" className="text-lg font-bold text-slate-900">
              Menu Produk
            </h2>
            <p className="text-sm text-slate-600">Klik produk untuk langsung menambah ke keranjang.</p>
          </div>
          <Button type="button" variant="outline" onClick={onClose} aria-label="Tutup Menu Produk">
            Tutup · F2
          </Button>
        </div>

        <div className="border-b border-slate-100 px-4 py-3 sm:px-6">
          <Input
            ref={inputRef}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama atau SKU…"
            aria-label="Cari produk"
            autoFocus
            className="min-h-12 text-base"
          />
          {(error || fromCache) && (
            <p className={`mt-2 text-sm font-semibold ${error ? "text-red-700" : "text-slate-600"}`} role="status">
              {error || "Menampilkan produk dari cache perangkat."}
            </p>
          )}
        </div>

        <div className="overflow-y-auto px-4 py-4 sm:px-6" aria-live="polite" aria-busy={loading}>
          {loading ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <div key={index} className="h-28 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-base font-bold text-slate-800">Produk tidak ditemukan</p>
              <p className="mt-1 text-sm text-slate-600">Coba kata kunci lain atau scan barcode lagi.</p>
            </div>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visible.map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() => onAdd(product)}
                    className="flex min-h-28 w-full flex-col items-start justify-between gap-2 rounded-xl border-2 border-slate-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-base font-bold text-slate-900">{product.name}</span>
                      <span className="block truncate text-sm text-slate-600">
                        {product.sku} · stok {formatNumber(product.stockBase)} {product.baseUnit.code}
                      </span>
                    </span>
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="text-base font-bold text-blue-700">
                        {lowestPrice(product) > 0 ? formatRupiah(lowestPrice(product)) : "Harga belum diatur"}
                      </span>
                      <span className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-bold text-white">
                        + Tambah
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
