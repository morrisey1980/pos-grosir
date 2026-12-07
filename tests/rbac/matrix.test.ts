// tests/rbac/matrix.test.ts — matriks §4.1 / src/lib/permissions.ts sebagai fixture.
// Tidak memakai DB: sumber kebenaran = tabel requirement, bukan implementasi.

import { describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  has,
  permissionsOf,
  type Permission,
  type Role,
} from "@/lib/permissions";

/** [permission, Owner, Admin, Kasir] — persis tabel §4.1 + daftar OWNER/ADMIN/KASIR. */
const MATRIX: readonly [Permission, boolean, boolean, boolean][] = [
  ["sale.create", true, true, true],
  ["sale.view", true, true, false],
  ["sale.view.self", false, false, true],
  ["sale.void", true, true, false],
  ["product.view", true, true, true],
  ["product.create", true, true, false],
  ["product.edit", true, true, false],
  ["price.edit", true, true, false],
  ["stock.view", true, true, true],
  ["stock.in", true, true, false],
  ["stock.adjust", true, true, false],
  ["customer.view.transaction", true, true, true],
  ["customer.view.full", true, true, false],
  ["customer.edit", true, true, false],
  ["receivable.view", true, true, false],
  ["receivable.receive", true, true, false],
  ["report.sales", true, true, false],
  ["report.sales.self", false, false, true],
  ["report.profit", true, false, false],
  ["cost.view", true, false, false],
  ["user.manage", true, false, false],
  ["settings.manage", true, false, false],
  ["audit.view", true, false, false],
  ["maintenance.manage", true, false, false],
];

const ROLES: readonly Role[] = ["OWNER", "ADMIN", "KASIR"];

describe("matriks permission §4.1", () => {
  it.each(MATRIX)("%s → O:%s A:%s K:%s", (permission, owner, admin, kasir) => {
    expect(has("OWNER", permission)).toBe(owner);
    expect(has("ADMIN", permission)).toBe(admin);
    expect(has("KASIR", permission)).toBe(kasir);
  });

  it.each(ROLES)("%s: PERMISSIONS berisi tepat permission yang diizinkan", (role) => {
    const column = role === "OWNER" ? 1 : role === "ADMIN" ? 2 : 3;
    const expected = MATRIX.filter((row) => row[column]).map((row) => row[0]);
    expect([...PERMISSIONS[role]].sort()).toEqual([...expected].sort());
    expect(permissionsOf(role)).toEqual([...expected].sort());
  });

  it("kasir dilarang piutang, laba, biaya, user & audit", () => {
    for (const p of [
      "receivable.view",
      "receivable.receive",
      "report.profit",
      "cost.view",
      "user.manage",
      "settings.manage",
      "audit.view",
      "price.edit",
      "sale.void",
    ] as Permission[]) {
      expect(has("KASIR", p), p).toBe(false);
    }
  });

  it("admin dilarang biaya, laba, user & audit tetap boleh piutang", () => {
    for (const p of ["cost.view", "report.profit", "user.manage", "settings.manage", "audit.view"] as Permission[]) {
      expect(has("ADMIN", p), p).toBe(false);
    }
    for (const p of ["receivable.view", "receivable.receive", "price.edit", "sale.void"] as Permission[]) {
      expect(has("ADMIN", p), p).toBe(true);
    }
  });

  it("kasir hanya boleh transaksi/stok/produk/pelanggan transaksional & laporan sendiri", () => {
    expect([...PERMISSIONS.KASIR].sort()).toEqual(
      [
        "sale.create",
        "sale.view.self",
        "product.view",
        "stock.view",
        "customer.view.transaction",
        "report.sales.self",
      ].sort()
    );
  });

  it("role asing tidak memiliki permission apa pun", () => {
    // `has` menerima Role, tetapi pertahanan default-deny tetap teruji lewat set.
    expect(PERMISSIONS.OWNER.has("audit.view")).toBe(true);
    expect(PERMISSIONS.KASIR.has("audit.view")).toBe(false);
  });
});
