// lib/permissions.ts — SUMBER KEBENARAN matriks role → permission (§4.1)

export type Role = "OWNER" | "ADMIN" | "KASIR" | "MASTER";

export type Permission =
  | "sale.create"
  | "sale.view"
  | "sale.view.self"
  | "sale.void"
  | "product.view"
  | "product.create"
  | "product.edit"
  | "price.edit" // tier harga & harga khusus pelanggan
  | "stock.view"
  | "stock.in"
  | "stock.adjust"
  | "customer.view.transaction"
  | "customer.view.full"
  | "customer.edit"
  | "receivable.view"
  | "receivable.receive"
  | "report.sales"
  | "report.sales.self"
  | "report.profit"
  | "cost.view" // cost_price & margin
  | "user.manage"
  | "settings.manage"
  | "audit.view"
  | "maintenance.manage";

const OWNER: Permission[] = [
  "sale.create",
  "sale.view",
  "sale.void",
  "product.view",
  "product.create",
  "product.edit",
  "price.edit",
  "stock.view",
  "stock.in",
  "stock.adjust",
  "customer.view.transaction",
  "customer.view.full",
  "customer.edit",
  "receivable.view",
  "receivable.receive",
  "report.sales",
  "report.profit",
  "cost.view",
  "user.manage",
  "settings.manage",
  "audit.view",
  "maintenance.manage",
];

const ADMIN: Permission[] = OWNER.filter(
  (p) =>
    ![
      "cost.view",
      "report.profit",
      "user.manage",
      "settings.manage",
      "audit.view",
      "maintenance.manage",
    ].includes(p)
);

/**
 * MASTER — akun teknis pemeliharaan. Sama dengan OWNER kecuali data modal &
 * laporan laba (tidak boleh melihat rahasia bisnis). Tetap memegang audit.view
 * dan maintenance.manage agar dapat mengelola sistem.
 */
const MASTER: Permission[] = OWNER.filter(
  (p) => !["cost.view", "report.profit"].includes(p)
);

const KASIR: Permission[] = [
  "sale.create",
  "sale.view.self",
  "product.view",
  "stock.view",
  "customer.view.transaction",
  "report.sales.self",
];

export const PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set(OWNER),
  ADMIN: new Set(ADMIN),
  KASIR: new Set(KASIR),
  MASTER: new Set(MASTER),
};

export const has = (role: Role, p: Permission): boolean => PERMISSIONS[role].has(p);

/** Daftar permission (urut) — dipakai GET /api/auth/me untuk usePermission(). */
export const permissionsOf = (role: Role): Permission[] =>
  [...PERMISSIONS[role]].sort();
