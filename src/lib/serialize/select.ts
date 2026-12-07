// lib/serialize/select.ts — SELECT per role (ADR-11): kolom rahasia TIDAK PERNAH
// ditarik dari DB untuk role ≠ OWNER.

import type { Prisma } from "@prisma/client";
import { has, type Role } from "@/lib/permissions";

// ---------------------------------------------------------------------------
// PRODUCT
// ---------------------------------------------------------------------------
export const productBaseSelect = {
  id: true,
  sku: true,
  name: true,
  barcode: true,
  description: true,
  baseUnitId: true,
  stockBase: true,
  minStock: true,
  moqBase: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  baseUnit: { select: { id: true, code: true, name: true, factor: true } },
  units: {
    select: {
      factor: true,
      isDefault: true,
      unit: { select: { id: true, code: true, name: true } },
    },
    orderBy: { isDefault: "desc" } as Prisma.ProductUnitOrderByWithRelationInput,
  },
  priceTiers: {
    where: { isActive: true },
    select: {
      id: true,
      unitId: true,
      minQty: true,
      minQtyBase: true,
      priceAmount: true,
      priority: true,
    },
    orderBy: { minQtyBase: "asc" } as Prisma.ProductPriceTierOrderByWithRelationInput,
  },
} satisfies Prisma.ProductSelect;

export type ProductBase = Prisma.ProductGetPayload<{ select: typeof productBaseSelect }>;

export const productOwnerSelect = {
  ...productBaseSelect,
  supplierId: true,
  costPrice: true, // ⚠️ RAHASIA OWNER
  lastCostPrice: true, // ⚠️ RAHASIA OWNER
  supplier: { select: { id: true, name: true } },
} satisfies Prisma.ProductSelect;

export type ProductOwner = Prisma.ProductGetPayload<{ select: typeof productOwnerSelect }>;

/** Select produk sesuai role — cabang eksplisit agar tipe tetap presisi. */
export function productSelect(role: Role) {
  return has(role, "cost.view") ? productOwnerSelect : productBaseSelect;
}

// ---------------------------------------------------------------------------
// SALE ITEM (costPrice = snapshot modal, OWNER only)
// ---------------------------------------------------------------------------
export const saleItemBaseSelect = {
  id: true,
  productId: true,
  productName: true,
  sku: true,
  unitId: true,
  unitCode: true,
  qtyBase: true,
  qtyUnit: true,
  unitFactor: true,
  tierUnitId: true,
  unitPrice: true,
  priceAmount: true,
  discount: true,
  total: true,
} satisfies Prisma.SaleItemSelect;

export type SaleItemBase = Prisma.SaleItemGetPayload<{ select: typeof saleItemBaseSelect }>;

export const saleItemOwnerSelect = {
  ...saleItemBaseSelect,
  costPrice: true, // ⚠️ RAHASIA OWNER
} satisfies Prisma.SaleItemSelect;

export type SaleItemOwner = Prisma.SaleItemGetPayload<{ select: typeof saleItemOwnerSelect }>;

export function saleItemSelect(role: Role) {
  return has(role, "cost.view") ? saleItemOwnerSelect : saleItemBaseSelect;
}

// ---------------------------------------------------------------------------
// PURCHASE ITEM (unitCost/totalCost = RAHASIA OWNER)
// ---------------------------------------------------------------------------
export const purchaseItemBaseSelect = {
  id: true,
  productId: true,
  product: { select: { id: true, sku: true, name: true } },
  unitId: true,
  unit: { select: { code: true, name: true } },
  qtyUnit: true,
  unitFactor: true,
  qtyBase: true,
} satisfies Prisma.PurchaseItemSelect;

export type PurchaseItemBase = Prisma.PurchaseItemGetPayload<{
  select: typeof purchaseItemBaseSelect;
}>;

export const purchaseItemOwnerSelect = {
  ...purchaseItemBaseSelect,
  unitCost: true, // ⚠️ RAHASIA OWNER
  total: true, // ⚠️ nilai beli
} satisfies Prisma.PurchaseItemSelect;

export type PurchaseItemOwner = Prisma.PurchaseItemGetPayload<{
  select: typeof purchaseItemOwnerSelect;
}>;
