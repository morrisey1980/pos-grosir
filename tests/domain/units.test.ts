// tests/domain/units.test.ts — konversi satuan ke satuan dasar (ADR-4), tanpa DB.

import { describe, expect, it } from "vitest";
import {
  defaultUnit,
  factorFor,
  factorForCode,
  fromBaseQty,
  toBaseQty,
  type ProductUnitInfo,
} from "@/lib/domain/units";

const BASE_ID = "u-pcs";

/** Produk dengan kelima satuan yang dipakai seed */
const units: ProductUnitInfo[] = [
  { unitId: BASE_ID, unitCode: "PCS", factor: 1, isDefault: true },
  { unitId: "u-lusin", unitCode: "LUSIN", factor: 12 },
  { unitId: "u-karton", unitCode: "KARTON", factor: 40 },
  { unitId: "u-box", unitCode: "BOX", factor: 24 },
  { unitId: "u-kg", unitCode: "KG", factor: 1000 },
];

describe("factorFor / factorForCode — faktor per produk", () => {
  it.each([
    ["PCS", 1],
    ["LUSIN", 12],
    ["KARTON", 40],
    ["BOX", 24],
    ["KG", 1000],
  ])("%s → faktor %i", (code, expected) => {
    const row = units.find((u) => u.unitCode === code)!;
    expect(factorFor(units, BASE_ID, row.unitId)).toBe(expected);
    expect(factorForCode(units, BASE_ID, code)).toBe(expected);
  });

  it("satuan dasar selalu faktor 1", () => {
    expect(factorFor(units, BASE_ID, BASE_ID)).toBe(1);
    expect(factorForCode(units, BASE_ID, "PCS")).toBe(1);
    expect(factorForCode(units, BASE_ID, "pcs")).toBe(1);
  });

  it("kode satuan dasar harus dikenal sebagai baris ProductUnit", () => {
    // factorForCode hanya mengenali PCS bila baris base memang ada di produk.
    expect(() => factorForCode([], BASE_ID, "PCS")).toThrow(/bukan satuan produk/);
  });

  it("perbandingan kode satuan case-insensitive", () => {
    expect(factorForCode(units, BASE_ID, "lusin")).toBe(12);
    expect(factorForCode(units, BASE_ID, "KaRtOn")).toBe(40);
  });

  it("faktor per produk mengalahkan faktor global satuan", () => {
    // KARTON global = 100, tetapi produk ini 40 pcs per karton.
    expect(factorForCode(units, BASE_ID, "KARTON")).toBe(40);
  });

  it("satuan asing / faktor < 1 ditolak", () => {
    expect(() => factorFor(units, BASE_ID, "u-asing")).toThrow(/bukan satuan produk/);
    expect(() => factorForCode(units, BASE_ID, "TON")).toThrow(/bukan satuan produk/);
    expect(() =>
      factorFor([{ unitId: "u-x", unitCode: "LUSIN", factor: 0 }], BASE_ID, "u-x")
    ).toThrow(/Faktor konversi/);
    expect(() =>
      factorForCode([{ unitId: "u-x", unitCode: "KG", factor: 0 }], BASE_ID, "KG")
    ).toThrow(/Faktor konversi/);
  });
});

describe("toBaseQty / fromBaseQty — PCS/LUSIN/KARTON/BOX/KG", () => {
  it.each([
    ["PCS", 25, 1, 25],
    ["LUSIN", 2, 12, 24],
    ["KARTON", 3, 40, 120],
    ["BOX", 2, 24, 48],
    ["KG", 1, 1000, 1000],
  ])("%s: %i unit × %i = %i base", (_code, qty, factor, expected) => {
    expect(toBaseQty(qty, factor)).toBe(expected);
  });

  it("konversi balik dibulatkan ke bawah", () => {
    expect(fromBaseQty(25, 12)).toBe(2);
    expect(fromBaseQty(120, 40)).toBe(3);
    expect(fromBaseQty(999, 1000)).toBe(0);
  });

  it("contoh nyata: 1 karton + 1 lusin + 1 box = 76 pcs", () => {
    const qtyBase =
      toBaseQty(1, factorForCode(units, BASE_ID, "KARTON")) +
      toBaseQty(1, factorForCode(units, BASE_ID, "LUSIN")) +
      toBaseQty(1, factorForCode(units, BASE_ID, "BOX"));
    expect(qtyBase).toBe(76);
  });
});

describe("defaultUnit", () => {
  it("memakai satuan berflag isDefault", () => {
    expect(defaultUnit(units, BASE_ID).unitCode).toBe("PCS");
  });

  it("jatuh ke satuan dasar bila tidak ada isDefault", () => {
    const noDefault: ProductUnitInfo[] = [
      { unitId: BASE_ID, unitCode: "PCS", factor: 1 },
      { unitId: "u-lusin", unitCode: "LUSIN", factor: 12 },
    ];
    expect(defaultUnit(noDefault, BASE_ID).unitCode).toBe("PCS");
  });

  it("fallback aman bila daftar kosong", () => {
    expect(defaultUnit([], BASE_ID)).toEqual({
      unitId: BASE_ID,
      unitCode: "",
      factor: 1,
      isDefault: true,
    });
  });
});
