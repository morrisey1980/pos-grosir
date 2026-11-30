// tests/domain/pricing.test.ts — resolvePrice & lineTotal (ADR-2/ADR-7), tanpa DB.

import { describe, expect, it } from "vitest";
import { lineTotal, resolvePrice } from "@/lib/domain/pricing";
import type { CustomerPriceInput, PriceTierInput } from "@/lib/domain/types";

/** Tier seed MIE-001: PCS 10rb · LUSIN 110rb (12 pcs) · KARTON 380rb (40 pcs). */
const tiers: PriceTierInput[] = [
  { unitId: "u-pcs", unitCode: "PCS", minQty: 1, minQtyBase: 1, unitFactor: 1, priceAmount: 10_000 },
  { unitId: "u-lusin", unitCode: "LUSIN", minQty: 1, minQtyBase: 12, unitFactor: 12, priceAmount: 110_000 },
  { unitId: "u-karton", unitCode: "KARTON", minQty: 1, minQtyBase: 40, unitFactor: 40, priceAmount: 380_000 },
];

describe("resolvePrice — harga bertingkat", () => {
  it("1 pcs → tier PCS", () => {
    expect(resolvePrice({ tiers, qtyBase: 1 })).toEqual({
      unitPrice: 10_000,
      priceAmount: 10_000,
      tierUnitId: "u-pcs",
      tierUnitCode: "PCS",
      source: "TIER",
    });
  });

  it("1 lusin (12 base) → tier LUSIN; unitPrice dibulatkan sekali", () => {
    expect(resolvePrice({ tiers, qtyBase: 12 })).toEqual({
      unitPrice: 9_167, // round(110000 / 12)
      priceAmount: 110_000,
      tierUnitId: "u-lusin",
      tierUnitCode: "LUSIN",
      source: "TIER",
    });
  });

  it("1 karton (40 base) → tier KARTON", () => {
    expect(resolvePrice({ tiers, qtyBase: 40 })).toEqual({
      unitPrice: 9_500,
      priceAmount: 380_000,
      tierUnitId: "u-karton",
      tierUnitCode: "KARTON",
      source: "TIER",
    });
  });

  it("memilih threshold terbesar yang memenuhi (bukan yang terkecil)", () => {
    expect(resolvePrice({ tiers, qtyBase: 25 }).tierUnitCode).toBe("LUSIN");
    expect(resolvePrice({ tiers, qtyBase: 41 }).tierUnitCode).toBe("KARTON");
  });

  it("qty di bawah semua threshold → FALLBACK tier terkecil", () => {
    // Bisa terjadi bila tier KARTON sudah dinonaktifkan tetapi minQtyBase tersisa.
    const onlyBulk: PriceTierInput[] = [tiers[2]!];
    const result = resolvePrice({ tiers: onlyBulk, qtyBase: 1 });
    expect(result.source).toBe("FALLBACK");
    expect(result.tierUnitCode).toBe("KARTON");
    expect(result.priceAmount).toBe(380_000);
  });

  it("tanpa tier sama sekali → harga 0", () => {
    expect(resolvePrice({ tiers: [], qtyBase: 10 })).toMatchObject({
      unitPrice: 0,
      priceAmount: 0,
      tierUnitId: null,
      source: "FALLBACK",
    });
  });

  it("faktor konversi < 1 ditolak", () => {
    const bad: PriceTierInput[] = [{ ...tiers[0]!, unitFactor: 0 }];
    expect(() => resolvePrice({ tiers: bad, qtyBase: 1 })).toThrow(/Faktor konversi/);
  });
});

describe("resolvePrice — harga khusus pelanggan", () => {
  const customerPrices: CustomerPriceInput[] = [
    {
      unitId: "u-karton",
      unitCode: "KARTON",
      minQty: 1,
      minQtyBase: 40,
      unitFactor: 40,
      priceAmount: 360_000,
      productId: "mie",
    },
  ];

  it("menimpa seluruh tier saat qty memenuhi", () => {
    const result = resolvePrice({ tiers, customerPrices, qtyBase: 40 });
    expect(result).toMatchObject({
      unitPrice: 9_000,
      priceAmount: 360_000,
      source: "CUSTOMER",
      tierUnitCode: "KARTON",
    });
  });

  it("tetap menimpa tier walaupun threshold customer belum terpenuhi", () => {
    const result = resolvePrice({ tiers, customerPrices, qtyBase: 12 });
    expect(result.source).toBe("CUSTOMER");
    expect(result.priceAmount).toBe(360_000);
  });

  it("customerPrices kosong → kembali ke tier produk", () => {
    expect(resolvePrice({ tiers, customerPrices: [], qtyBase: 40 }).source).toBe("TIER");
    expect(resolvePrice({ tiers, customerPrices: null, qtyBase: 40 }).priceAmount).toBe(380_000);
  });
});

describe("lineTotal — satu kali pembulatan", () => {
  it("1 lusin tepat 110000 (bukan 12 × round(110000/12) = 110004)", () => {
    expect(lineTotal({ priceAmount: 110_000, unitFactor: 12, qtyBase: 12 })).toBe(110_000);
  });

  it("2 lusin = 220000", () => {
    expect(lineTotal({ priceAmount: 110_000, unitFactor: 12, qtyBase: 24 })).toBe(220_000);
  });

  it("1 pcs dari tier lusin dibulatkan sekali", () => {
    expect(lineTotal({ priceAmount: 110_000, unitFactor: 12, qtyBase: 1 })).toBe(9_167);
  });

  it("diskon dikurangkan, tidak pernah negatif", () => {
    expect(lineTotal({ priceAmount: 110_000, unitFactor: 12, qtyBase: 12, discount: 5_000 })).toBe(105_000);
    expect(lineTotal({ priceAmount: 10_000, unitFactor: 1, qtyBase: 1, discount: 99_999 })).toBe(0);
  });

  it("faktor < 1 ditolak", () => {
    expect(() => lineTotal({ priceAmount: 1_000, unitFactor: 0, qtyBase: 1 })).toThrow(/Faktor konversi/);
  });
});
