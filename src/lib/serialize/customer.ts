// lib/serialize/customer.ts — proyeksi per role (§3.4 / ADR-6).
// KASIR: CustomerTransactionDto (tanpa riwayat piutang; hanya creditAvailable).
// ADMIN/OWNER: penuh (outstanding, riwayat ringkas, catatan).

import type { Role } from "@/lib/permissions";

export interface CustomerPriceDto {
  id?: string;
  productId: string;
  product?: string;
  unitCode: string;
  minQty: number;
  minQtyBase?: number;
  priceAmount: number;
}

export interface CustomerDto {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  limitPiutang: number;
  limitTempo: number;
  // --- turunan (boleh untuk kasir — ADR-6) ---
  outstanding: number;
  creditAvailable: number;
  appliedPrices: {
    productId: string;
    product?: string;
    unitCode: string;
    priceAmount: number;
  }[];
  // --- hanya customer.view.full ---
  address?: string | null;
  note?: string | null;
  isActive?: boolean;
  createdAt?: string;
  totalSales?: number;
  lastSaleAt?: string | null;
}

export interface CustomerRow {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  address: string | null;
  note: string | null;
  limitPiutang: number;
  limitTempo: number;
  isActive: boolean;
  createdAt: Date;
  prices?: {
    id: string;
    productId: string;
    unit: { code: string };
    minQty: number;
    minQtyBase: number;
    priceAmount: number;
    product?: { name: string } | null;
  }[];
}

export function toCustomerDto(args: {
  c: CustomerRow;
  role: Role;
  outstanding?: number;
  history?: { totalSales: number; lastSaleAt: Date | null };
}): CustomerDto {
  const { c, role, outstanding = 0, history } = args;
  const full = role !== "KASIR"; // customer.view.full dimiliki OWNER & ADMIN

  const dto: CustomerDto = {
    id: c.id,
    code: c.code,
    name: c.name,
    phone: c.phone,
    limitPiutang: c.limitPiutang,
    limitTempo: c.limitTempo,
    outstanding: full ? outstanding : 0,
    creditAvailable: Math.max(0, c.limitPiutang - outstanding),
    appliedPrices: (c.prices ?? []).map((p) => ({
      productId: p.productId,
      product: p.product?.name,
      unitCode: p.unit.code,
      priceAmount: p.priceAmount,
    })),
  };

  if (full) {
    dto.address = c.address;
    dto.note = c.note;
    dto.isActive = c.isActive;
    dto.createdAt = c.createdAt.toISOString();
    if (history) {
      dto.totalSales = history.totalSales;
      dto.lastSaleAt = history.lastSaleAt ? history.lastSaleAt.toISOString() : null;
    }
  }
  return dto;
}
