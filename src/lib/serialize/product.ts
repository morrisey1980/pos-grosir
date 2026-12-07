// lib/serialize/product.ts — ProductDto per role (§3.3). Key rahasia tidak pernah
// masuk JSON bila role ≠ OWNER (key-nya tidak dibentuk sama sekali).

import { has, type Role } from "@/lib/permissions";
import type { ProductBase, ProductOwner } from "./select";

export type ProductRow = ProductBase &
  Partial<Pick<ProductOwner, "costPrice" | "lastCostPrice" | "supplierId" | "supplier">>;

export interface ProductTierDto {
  id?: string;
  unitId?: string;
  unitCode: string;
  minQty: number;
  minQtyBase: number;
  priceAmount: number;
}

export interface ProductDto {
  id: string;
  sku: string;
  name: string;
  barcode: string | null;
  description: string | null;
  baseUnit: { id?: string; code: string; name: string; factor?: number };
  units: {
    unit: { id?: string; code: string; name: string };
    factor: number;
    isDefault: boolean;
  }[];
  priceTiers: ProductTierDto[];
  stockBase: number;
  minStock: number;
  moqBase: number;
  isActive: boolean;
  supplierId?: string | null;
  supplier?: { id: string; name: string };
  costPrice?: number;
  lastCostPrice?: number;
  updatedAt?: string;
}

export function toProductDto(p: ProductRow, role: Role): ProductDto {
  const base: ProductDto = {
    id: p.id,
    sku: p.sku,
    name: p.name,
    barcode: p.barcode,
    description: p.description,
    baseUnit: {
      id: p.baseUnit.id,
      code: p.baseUnit.code,
      name: p.baseUnit.name,
      factor: p.baseUnit.factor,
    },
    units: p.units.map((u) => ({
      unit: { id: u.unit.id, code: u.unit.code, name: u.unit.name },
      factor: u.factor,
      isDefault: u.isDefault,
    })),
    priceTiers: p.priceTiers.map((t) => ({
      id: t.id,
      unitId: t.unitId,
      unitCode: codeOf(p, t.unitId),
      minQty: t.minQty,
      minQtyBase: t.minQtyBase,
      priceAmount: t.priceAmount,
    })),
    stockBase: p.stockBase,
    minStock: p.minStock,
    moqBase: p.moqBase,
    isActive: p.isActive,
    updatedAt: p.updatedAt instanceof Date ? p.updatedAt.toISOString() : String(p.updatedAt),
  };

  if (!has(role, "cost.view")) return base; // tidak ada key costPrice/lastCostPrice/supplier

  return {
    ...base,
    supplierId: p.supplierId ?? null,
    supplier: p.supplier ?? undefined,
    costPrice: p.costPrice ?? 0,
    lastCostPrice: p.lastCostPrice ?? 0,
  };
}

function codeOf(p: ProductRow, unitId: string): string {
  if (p.baseUnit.id === unitId) return p.baseUnit.code;
  return p.units.find((u) => u.unit.id === unitId)?.unit.code ?? "";
}

/** Projection ringkas untuk list (lebih murah, tetap tanpa field rahasia). */
export interface ProductListItemDto extends ProductDto {
  lowStock?: boolean;
}
