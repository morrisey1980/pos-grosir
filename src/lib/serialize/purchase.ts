// lib/serialize/purchase.ts — unitCost/totalCost hanya OWNER (§3.5).
// Untuk ADMIN: field diganti `totalCostHidden: true` (bukan sekadar disembunyikan UI).

import { has, type Role } from "@/lib/permissions";
import type { PurchaseItemBase, PurchaseItemOwner } from "./select";

export type PurchaseItemRow = PurchaseItemBase &
  Partial<Pick<PurchaseItemOwner, "unitCost" | "total">>;

export interface PurchaseItemDto {
  id: string;
  productId: string;
  product?: { id: string; sku: string; name: string };
  unitCode?: string;
  qtyUnit: number;
  unitFactor: number;
  qtyBase: number;
  unitCost?: number; // ⚠️ OWNER only
  total?: number; // ⚠️ OWNER only
}

export interface PurchaseDto {
  id: string;
  code: string;
  supplierId: string;
  supplier?: { id: string; name: string };
  status: string;
  receivedAt: string;
  note?: string | null;
  items: PurchaseItemDto[];
  totalCost?: number; // ⚠️ OWNER only
  totalCostHidden?: boolean; // untuk ADMIN (§3.5)
  createdBy?: { id: string; name: string };
}

export function toPurchaseDto(args: {
  p: {
    id: string;
    code: string;
    supplierId: string;
    status: string;
    totalCost: number;
    receivedAt: Date;
    note?: string | null;
    supplier?: { id: string; name: string } | null;
    userId?: string;
  };
  items: PurchaseItemRow[];
  role: Role;
  creatorName?: string;
}): PurchaseDto {
  const { p, items, role, creatorName } = args;
  const owner = has(role, "cost.view");

  const dto: PurchaseDto = {
    id: p.id,
    code: p.code,
    supplierId: p.supplierId,
    supplier: p.supplier ?? undefined,
    status: p.status,
    receivedAt: p.receivedAt.toISOString(),
    note: p.note ?? null,
    items: items.map((it) => {
      const item: PurchaseItemDto = {
        id: it.id,
        productId: it.productId,
        product: it.product,
        unitCode: it.unit?.code,
        qtyUnit: it.qtyUnit,
        unitFactor: it.unitFactor,
        qtyBase: it.qtyBase,
      };
      if (owner) {
        item.unitCost = it.unitCost;
        item.total = it.total;
      }
      return item;
    }),
    createdBy: creatorName ? { id: p.userId ?? "", name: creatorName } : undefined,
  };

  if (owner) {
    dto.totalCost = p.totalCost;
  } else {
    dto.totalCostHidden = true; // §3.5: ADMIN melihat bendera, bukan angka
  }
  return dto;
}
