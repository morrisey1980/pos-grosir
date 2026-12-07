// lib/serialize/sale.ts — DTO penjualan per role (§3.6). costPrice & profit: OWNER saja.

import { has, type Role } from "@/lib/permissions";
import type { SaleItemBase, SaleItemOwner } from "./select";

export type SaleItemRow = SaleItemBase & Partial<Pick<SaleItemOwner, "costPrice">>;

export interface SaleItemDto {
  id?: string;
  productId: string;
  productName: string;
  sku: string;
  unitCode: string;
  qtyUnit: number;
  qtyBase: number;
  unitPrice: number;
  priceAmount: number;
  tierUnitCode?: string | null;
  discount: number;
  total: number;
  costPrice?: number; // ⚠️ OWNER only
  profit?: number; // ⚠️ OWNER only
}

export interface ReceivableDto {
  saleId: string;
  customer?: string | null;
  total: number;
  paid: number;
  remaining: number;
  dueDate: string | null;
  isOverdue: boolean;
}

export interface SaleDetailDto {
  id: string;
  code: string;
  customerId: string | null;
  customerName: string | null;
  paymentType: string;
  status: string;
  source?: string;
  subtotal: number;
  lineDiscount: number;
  globalDiscount: number;
  total: number;
  paidAmount: number;
  change: number;
  occurredAt: string;
  receivedAt?: string;
  dueDate: string | null;
  isOverdue: boolean;
  createdBy: string;
  cashier?: { id: string; name: string };
  voidedAt?: string | null;
  voidReason?: string | null;
  printCount: number;
  note?: string | null;
  items: SaleItemDto[];
  receivable: ReceivableDto | null;
  profit?: number; // ⚠️ OWNER only (total − cogs)
}

export interface SaleListItemDto {
  id: string;
  code: string;
  occurredAt: string;
  customerName: string | null;
  customerId?: string | null;
  cashier: { id: string; name: string };
  paymentType: string;
  status: string;
  source?: string;
  total: number;
  paidAmount: number;
  remaining: number;
  isOverdue: boolean;
  itemCount: number;
  printCount: number;
}

const iso = (d: Date | string | null | undefined): string | null =>
  d == null ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString();

export function toItemDto(item: SaleItemRow, role: Role): SaleItemDto {
  const dto: SaleItemDto = {
    id: item.id,
    productId: item.productId,
    productName: item.productName,
    sku: item.sku,
    unitCode: item.unitCode,
    qtyUnit: item.qtyUnit,
    qtyBase: item.qtyBase,
    unitPrice: item.unitPrice,
    priceAmount: item.priceAmount,
    tierUnitCode: item.tierUnitId,
    discount: item.discount,
    total: item.total,
  };
  if (has(role, "cost.view") && item.costPrice !== undefined) {
    dto.costPrice = item.costPrice;
    dto.profit = item.total - item.costPrice * item.qtyBase;
  }
  return dto;
}

export function toSaleDetailDto(args: {
  sale: {
    id: string;
    code: string;
    customerId: string | null;
    customerName: string | null;
    paymentType: string;
    status: string;
    source?: string;
    subtotal: number;
    lineDiscount: number;
    globalDiscount: number;
    total: number;
    paidAmount: number;
    change: number;
    occurredAt: Date | string;
    receivedAt?: Date | string;
    dueDate?: Date | string | null;
    createdBy: string;
    voidedAt?: Date | string | null;
    voidReason?: string | null;
    printCount: number;
    note?: string | null;
  };
  items: SaleItemRow[];
  paid: number;
  cashier?: { id: string; name: string };
  role: Role;
}): SaleDetailDto {
  const { sale, items, paid, cashier, role } = args;
  const remaining = Math.max(0, sale.total - paid);
  const isOverdue =
    remaining > 0 && !!sale.dueDate && new Date(sale.dueDate).getTime() < Date.now();

  const dto: SaleDetailDto = {
    id: sale.id,
    code: sale.code,
    customerId: sale.customerId,
    customerName: sale.customerName,
    paymentType: sale.paymentType,
    status: sale.status,
    source: sale.source,
    subtotal: sale.subtotal,
    lineDiscount: sale.lineDiscount,
    globalDiscount: sale.globalDiscount,
    total: sale.total,
    paidAmount: sale.paidAmount,
    change: sale.change,
    occurredAt: iso(sale.occurredAt)!,
    receivedAt: sale.receivedAt ? iso(sale.receivedAt)! : undefined,
    dueDate: iso(sale.dueDate),
    isOverdue,
    createdBy: sale.createdBy,
    cashier,
    voidedAt: iso(sale.voidedAt),
    voidReason: sale.voidReason ?? null,
    printCount: sale.printCount,
    note: sale.note ?? null,
    items: items.map((i) => toItemDto(i, role)),
    receivable:
      sale.paymentType === "TEMPO"
        ? {
            saleId: sale.id,
            customer: sale.customerName,
            total: sale.total,
            paid,
            remaining,
            dueDate: iso(sale.dueDate),
            isOverdue,
          }
        : null,
  };

  if (has(role, "cost.view")) {
    const cogs = items.reduce((acc, i) => acc + (i.costPrice ?? 0) * i.qtyBase, 0);
    dto.profit = sale.total - cogs;
  }
  return dto;
}
