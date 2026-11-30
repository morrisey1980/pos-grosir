// lib/domain/pricing.ts — resolvePrice: server SELALU menghitung ulang harga (ADR-7).

import { roundRupiah } from "./money";
import type { CustomerPriceInput, PriceTierInput, ResolvedPrice } from "./types";

export interface ResolvePriceArgs {
  /** Tier harga produk (sudah difilter isActive), lengkap dengan unitFactor per produk. */
  tiers: PriceTierInput[];
  /** Harga khusus pelanggan (kosong/null bila tanpa pelanggan) — MENIMPA seluruh tier. */
  customerPrices?: CustomerPriceInput[] | null;
  /** Kuantitas dalam SATUAN DASAR. */
  qtyBase: number;
}

const byBestThreshold = (
  a: { minQtyBase: number },
  b: { minQtyBase: number }
): number => b.minQtyBase - a.minQtyBase;

const bySmallestThreshold = (
  a: { minQtyBase: number },
  b: { minQtyBase: number }
): number => a.minQtyBase - b.minQtyBase;

/**
 * Konversi harga per satuan tier → harga per satuan dasar.
 * unitPrice = round(priceAmount / unitFactor).
 */
function pricePerBase(priceAmount: number, unitFactor: number): number {
  if (unitFactor < 1) throw new Error("Faktor konversi wajib ≥ 1");
  return roundRupiah(priceAmount / unitFactor);
}

/**
 * Fungsi utama: tentukan harga SATUAN DASAR untuk sebuah baris transaksi.
 *
 * Aturan (§3.1 "Harga" & ADR-7):
 *  1. Harga khusus pelanggan (bila ada baris yang cocok) MENIMPA seluruh tier.
 *  2. Selain itu: tier dengan minQtyBase terbesar yang ≤ qtyBase.
 *  3. Tidak ada yang cocok → threshold terkecil (FALLBACK).
 *  4. Tidak ada tier sama sekali → harga 0 (validator API harus menolak).
 */
export function resolvePrice(args: ResolvePriceArgs): ResolvedPrice {
  const { tiers, customerPrices, qtyBase } = args;

  const pick = <T extends { minQtyBase: number }>(
    list: T[]
  ): { row: T; matched: boolean } | null => {
    if (!list || list.length === 0) return null;
    const eligible = list
      .filter((t) => t.minQtyBase <= qtyBase)
      .sort(byBestThreshold);
    if (eligible.length > 0) return { row: eligible[0], matched: true };
    const smallest = [...list].sort(bySmallestThreshold)[0];
    return { row: smallest, matched: false };
  };

  const customPick =
    customerPrices && customerPrices.length > 0 ? pick(customerPrices) : null;

  if (customPick) {
    const cp = customPick.row;
    return {
      unitPrice: pricePerBase(cp.priceAmount, cp.unitFactor),
      priceAmount: cp.priceAmount,
      tierUnitId: cp.unitId,
      tierUnitCode: cp.unitCode,
      source: "CUSTOMER",
    };
  }

  const tierPick = pick(tiers);
  if (tierPick) {
    const tier = tierPick.row;
    return {
      unitPrice: pricePerBase(tier.priceAmount, tier.unitFactor),
      priceAmount: tier.priceAmount,
      tierUnitId: tier.unitId,
      tierUnitCode: tier.unitCode,
      source: tierPick.matched ? "TIER" : "FALLBACK",
    };
  }

  return {
    unitPrice: 0,
    priceAmount: 0,
    tierUnitId: null,
    tierUnitCode: null,
    source: "FALLBACK",
  };
}

/**
 * Total baris = round(priceAmount × qtyBase / unitFactor) − discount.
 *
 * Rumus memakai harga per satuan tier (priceAmount) agar 1 lusin selalu tepat
 * Rp110.000 (bukan 12 × round(110000/12) = Rp110.004). Saat faktor membagi
 * rata, hasil identik dengan qtyBase × unitPrice (ADR-2: bulatkan sekali).
 */
export function lineTotal(args: {
  priceAmount: number;
  unitFactor: number;
  qtyBase: number;
  discount?: number;
}): number {
  const { priceAmount, unitFactor, qtyBase, discount = 0 } = args;
  if (unitFactor < 1) throw new Error("Faktor konversi wajib ≥ 1");
  const gross = Math.round((priceAmount * qtyBase) / unitFactor);
  const net = gross - discount;
  return net < 0 ? 0 : net;
}
