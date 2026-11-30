// Helper harga sisi client — PREVIEW saja. Server tetap menghitung ulang harga
// saat POST /api/sales & sinkronisasi (ADR-7). Semua angka rupiah integer.

import { apiGet, query } from "@/lib/api/client";
import { lineTotal, resolvePrice } from "@/lib/domain/pricing";
import type {
  CustomerPriceInput,
  PriceTierInput,
  ResolvedPrice,
} from "@/lib/domain/types";
import type { CustomerDto, ProductDto, PriceTierDto } from "@/types/api";

export interface ClientPrice {
  /** Harga per satuan dasar. */
  unitPrice: number;
  /** Harga per unit pada tier yang terpilih (dipakai rumus baris). */
  priceAmount: number;
  tierUnitCode: string | null;
  source: ResolvedPrice["source"];
  fromServer: boolean;
}

export interface UnitOption {
  code: string;
  name: string;
  factor: number;
  isDefault: boolean;
}

export function unitFactorOf(product: ProductDto, unitCode: string): number {
  const code = unitCode.toUpperCase();
  if (product.baseUnit.code.toUpperCase() === code) return 1;
  const found = product.units.find((u) => u.unit.code.toUpperCase() === code);
  return found && found.factor >= 1 ? found.factor : 1;
}

export function unitOptions(product: ProductDto): UnitOption[] {
  const options: UnitOption[] = [
    {
      code: product.baseUnit.code,
      name: product.baseUnit.name || product.baseUnit.code,
      factor: 1,
      isDefault: !product.units.some((u) => u.isDefault),
    },
  ];
  for (const u of product.units) {
    options.push({
      code: u.unit.code,
      name: u.unit.name || u.unit.code,
      factor: u.factor,
      isDefault: u.isDefault,
    });
  }
  return options;
}

function tierInputs(product: ProductDto, tiers: PriceTierDto[] = product.priceTiers): PriceTierInput[] {
  return tiers
    .filter((t) => t.priceAmount > 0)
    .map((t) => {
      const factor = unitFactorOf(product, t.unitCode);
      return {
        unitId: t.unitId ?? t.unitCode,
        unitCode: t.unitCode,
        minQty: t.minQty || 1,
        minQtyBase: t.minQtyBase || t.minQty * factor || 1,
        unitFactor: factor,
        priceAmount: t.priceAmount,
      };
    });
}

function customerInputs(customer: CustomerDto | null, product: ProductDto): CustomerPriceInput[] {
  if (!customer) return [];
  return (customer.appliedPrices ?? [])
    .filter((p) => p.productId === product.id)
    .map((p) => {
      const factor = unitFactorOf(product, p.unitCode);
      return {
        unitId: p.unitCode,
        unitCode: p.unitCode,
        minQty: p.minQty ?? 1,
        minQtyBase: (p.minQty ?? 1) * factor,
        unitFactor: factor,
        priceAmount: p.priceAmount,
        productId: p.productId,
      };
    });
}

function fromResolved(resolved: ResolvedPrice, fromServer: boolean): ClientPrice {
  return {
    unitPrice: resolved.unitPrice,
    priceAmount: resolved.priceAmount,
    tierUnitCode: resolved.tierUnitCode,
    source: resolved.source,
    fromServer,
  };
}

/** Hitung preview dari tier produk + harga khusus pelanggan yang sudah tercache. */
export function localPrice(args: {
  product: ProductDto;
  unitCode: string;
  qtyBase: number;
  customer: CustomerDto | null;
}): ClientPrice {
  const resolved = resolvePrice({
    tiers: tierInputs(args.product),
    customerPrices: customerInputs(args.customer, args.product),
    qtyBase: Math.max(1, args.qtyBase),
  });
  return fromResolved(resolved, false);
}

/** Total satu baris: diskon tidak boleh membuat total negatif. */
export function lineAmount(args: {
  price: ClientPrice;
  factor: number;
  qtyBase: number;
  discount: number;
}): number {
  const { price, factor, qtyBase, discount } = args;
  if (price.priceAmount > 0) {
    return lineTotal({ priceAmount: price.priceAmount, unitFactor: factor, qtyBase, discount });
  }
  return Math.max(0, price.unitPrice * qtyBase - discount);
}

// --- Interpretasi tanggapan GET /api/products/:id/prices -----------------
// Endpoint bisa mengembalikan harga ter-resolve ATAU daftar tier; keduanya
// diterima supaya UI tetap bekerja saat backend masih dalam pengembangan.

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const asNumber = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const asString = (v: unknown): string | null => (typeof v === "string" ? v : null);

function parseTiers(value: unknown, product: ProductDto): PriceTierDto[] {
  return asArray(value)
    .map((row) => {
      const r = asRecord(row);
      if (!r) return null;
      const priceAmount = asNumber(r.priceAmount);
      const unitCode = asString(r.unitCode) ?? asString(asRecord(r.unit)?.code);
      if (priceAmount === null || !unitCode) return null;
      const minQty = asNumber(r.minQty) ?? 1;
      const factor = unitFactorOf(product, unitCode);
      return {
        unitCode,
        minQty,
        minQtyBase: asNumber(r.minQtyBase) ?? minQty * factor,
        priceAmount,
      } satisfies PriceTierDto;
    })
    .filter((t): t is PriceTierDto => t !== null);
}

function parsePriceResponse(
  data: unknown,
  product: ProductDto,
  qtyBase: number,
  customer: CustomerDto | null
): ClientPrice | null {
  const root = asRecord(data);
  if (!root) return null;

  const unitPrice = asNumber(root.unitPrice);
  const priceAmount = asNumber(root.priceAmount);
  if (unitPrice !== null || priceAmount !== null) {
    const source = asString(root.source);
    return {
      unitPrice: unitPrice ?? priceAmount ?? 0,
      priceAmount: priceAmount ?? unitPrice ?? 0,
      tierUnitCode: asString(root.tierUnitCode) ?? asString(root.unitCode),
      source:
        source === "CUSTOMER" || source === "TIER" || source === "FALLBACK"
          ? source
          : "TIER",
      fromServer: true,
    };
  }

  const tiers = parseTiers(root.priceTiers ?? root.tiers, product);
  if (tiers.length === 0) return null;
  const resolved = resolvePrice({
    tiers: tierInputs(product, tiers),
    customerPrices: customerInputs(customer, product),
    qtyBase: Math.max(1, qtyBase),
  });
  return fromResolved(resolved, true);
}

const cache = new Map<string, ClientPrice>();

function cacheKey(args: {
  product: ProductDto;
  unitCode: string;
  qtyBase: number;
  customer: CustomerDto | null;
}): string {
  return `${args.product.id}|${args.unitCode.toUpperCase()}|${args.qtyBase}|${args.customer?.id ?? "-"}`;
}

/**
 * Ambil harga terbaik: coba endpoint server bila online, fallback ke cache
 * IndexedDB/tier lokal bila endpoint belum tersedia atau sedang offline.
 */
export async function lookupPrice(args: {
  product: ProductDto;
  unitCode: string;
  qtyBase: number;
  customer: CustomerDto | null;
  online: boolean;
}): Promise<ClientPrice> {
  const key = cacheKey(args);
  const cached = cache.get(key);
  if (cached && !args.online) return cached;

  if (args.online) {
    try {
      const data = await apiGet<unknown>(
        `/api/products/${encodeURIComponent(args.product.id)}/prices${query({
          unitCode: args.unitCode,
          qty: args.qtyBase,
        })}`
      );
      const parsed = parsePriceResponse(data, args.product, args.qtyBase, args.customer);
      if (parsed) {
        if (cache.size > 200) cache.delete(cache.keys().next().value ?? "");
        cache.set(key, parsed);
        return parsed;
      }
    } catch {
      // Endpoint opsional/belum tersedia → pakai hitungan lokal.
    }
  }

  const fallback = localPrice(args);
  if (cache.size > 200) cache.delete(cache.keys().next().value ?? "");
  cache.set(key, fallback);
  return fallback;
}
