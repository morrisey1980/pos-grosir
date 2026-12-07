// tests/rbac/master.test.ts — matriks role MASTER (akun teknis pemeliharaan).
// Murni unit test: sumber kebenaran = src/lib/permissions.ts, tanpa DB.

import { describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  has,
  permissionsOf,
  type Permission,
  type Role,
} from "@/lib/permissions";

const sorted = (values: Iterable<Permission>): Permission[] => [...values].sort();

describe("role MASTER — permission wajib", () => {
  it.each([
    "sale.create",
    "audit.view",
    "maintenance.manage",
    "settings.manage",
    "user.manage",
  ] as Permission[])("MASTER memiliki %s", (permission) => {
    expect(has("MASTER", permission), permission).toBe(true);
  });

  it("MASTER diperlakukan seperti ADMIN untuk data modal: tanpa cost.view & report.profit", () => {
    for (const permission of ["cost.view", "report.profit"] as Permission[]) {
      expect(has("MASTER", permission), permission).toBe(false);
    }
  });

  it("ADMIN tidak memiliki maintenance.manage", () => {
    expect(has("ADMIN", "maintenance.manage")).toBe(false);
  });

  it("MASTER tetap boleh audit & maintenance meskipun bukan OWNER", () => {
    expect(has("MASTER", "audit.view")).toBe(true);
    expect(has("MASTER", "maintenance.manage")).toBe(true);
  });
});

describe("role MASTER — kesetaraan dengan OWNER", () => {
  it("PERMISSIONS.MASTER == OWNER minus {cost.view, report.profit}", () => {
    const expected = [...PERMISSIONS.OWNER]
      .filter((p) => p !== "cost.view" && p !== "report.profit")
      .sort();
    expect(sorted(PERMISSIONS.MASTER)).toEqual(expected);
    expect(permissionsOf("MASTER")).toEqual(expected);
  });

  it("MASTER mencakup izin operasional KASIR (kecuali izin ber-scope .self milik KASIR)", () => {
    // KASIR punya izin ber-scope ".self" (sale.view.self, report.sales.self)
    // yang memang hanya untuk peran kasir; MASTER mewarisi versi penuh
    // OWNER (sale.view, report.sales). Selain itu MASTER harus superset KASIR.
    const selfScoped = new Set(["sale.view.self", "report.sales.self"]);
    for (const permission of PERMISSIONS.KASIR) {
      if (selfScoped.has(permission)) continue;
      expect(has("MASTER", permission), permission).toBe(true);
    }
    // Versi penuh tetap ada di MASTER.
    expect(has("MASTER", "sale.view")).toBe(true);
    expect(has("MASTER", "report.sales")).toBe(true);
  });
});

describe("role MASTER — assertion tabel lengkap", () => {
  const ROLES: readonly Role[] = ["OWNER", "ADMIN", "KASIR", "MASTER"];

  it.each(ROLES)("%s: permissionOf konsisten dengan PERMISSIONS set", (role) => {
    expect(permissionsOf(role)).toEqual(sorted(PERMISSIONS[role]));
  });

  it("hanya OWNER & MASTER yang boleh maintenance.manage", () => {
    expect(has("OWNER", "maintenance.manage")).toBe(true);
    expect(has("MASTER", "maintenance.manage")).toBe(true);
    expect(has("ADMIN", "maintenance.manage")).toBe(false);
    expect(has("KASIR", "maintenance.manage")).toBe(false);
  });

  it("hanya OWNER yang boleh melihat cost & laba", () => {
    for (const permission of ["cost.view", "report.profit"] as Permission[]) {
      expect(has("OWNER", permission), permission).toBe(true);
      expect(has("MASTER", permission), permission).toBe(false);
      expect(has("ADMIN", permission), permission).toBe(false);
      expect(has("KASIR", permission), permission).toBe(false);
    }
  });
});
