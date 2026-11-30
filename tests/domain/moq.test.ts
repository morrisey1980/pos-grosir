// tests/domain/moq.test.ts — minimum order qty dalam satuan dasar, tanpa DB.

import { describe, expect, it } from "vitest";
import { checkMoq, checkPositiveQty } from "@/lib/domain/moq";

const base = {
  productName: "Indomie Goreng",
  baseUnitCode: "PCS",
  moqBase: 40,
};

describe("checkMoq", () => {
  it("lulus bila qtyBase sama dengan MOQ", () => {
    expect(checkMoq({ ...base, qtyBase: 40 })).toEqual({ ok: true });
  });

  it("lulus bila qtyBase melebihi MOQ", () => {
    expect(checkMoq({ ...base, qtyBase: 41 })).toEqual({ ok: true });
  });

  it("lulus tanpa MOQ (moqBase ≤ 1)", () => {
    expect(checkMoq({ ...base, moqBase: 1, qtyBase: 1 })).toEqual({ ok: true });
    expect(checkMoq({ ...base, moqBase: 0, qtyBase: 1 })).toEqual({ ok: true });
  });

  it("gagal bila qtyBase di bawah MOQ, lengkap dengan pesan & field", () => {
    expect(checkMoq({ ...base, qtyBase: 25 })).toEqual({
      ok: false,
      message: "Minimal pembelian Indomie Goreng: 40 pcs",
      fields: { qtyBase: "minimal 40" },
    });
  });

  it("menyertakan index baris pada field error", () => {
    expect(checkMoq({ ...base, qtyBase: 12, itemIndex: 2 })).toEqual({
      ok: false,
      message: "Minimal pembelian Indomie Goreng: 40 pcs",
      fields: { "items[2].qtyBase": "minimal 40" },
    });
  });

  it("MOQ dibandingkan dalam satuan dasar, bukan qty unit", () => {
    // 1 karton = 40 pcs → lolos; 1 lusin = 12 pcs → gagal.
    expect(checkMoq({ ...base, qtyBase: 1 * 40 })).toEqual({ ok: true });
    expect(checkMoq({ ...base, qtyBase: 1 * 12 }).ok).toBe(false);
  });
});

describe("checkPositiveQty", () => {
  it("lulus untuk qty > 0", () => {
    expect(checkPositiveQty(1)).toEqual({ ok: true });
    expect(checkPositiveQty(40, 0)).toEqual({ ok: true });
  });

  it.each([0, -1])("menolak qty %i", (qty) => {
    expect(checkPositiveQty(qty)).toEqual({
      ok: false,
      message: "Kuantitas harus lebih dari 0",
      fields: { qtyBase: "harus > 0" },
    });
  });

  it("menyertakan index baris pada field error", () => {
    expect(checkPositiveQty(0, 1).fields).toEqual({
      "items[1].qtyBase": "harus > 0",
    });
  });
});
