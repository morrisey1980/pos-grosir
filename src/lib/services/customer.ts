// lib/services/customer.ts (M5) — pelanggan, limit/tempo, harga khusus.
// Proyeksi role memakai toCustomerDto (KASIR hanya creditAvailable, bukan riwayat).

import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { toCustomerDto, type CustomerRow } from "@/lib/serialize/customer";
import { db, withTx } from "./db";
import { audit } from "./audit";

const customerSelect = {
  id: true,
  code: true,
  name: true,
  phone: true,
  address: true,
  note: true,
  limitPiutang: true,
  limitTempo: true,
  isActive: true,
  createdAt: true,
  prices: {
    select: {
      id: true,
      productId: true,
      minQty: true,
      minQtyBase: true,
      priceAmount: true,
      unit: { select: { code: true } },
      product: { select: { name: true } },
    },
  },
} satisfies Prisma.CustomerSelect;

type CustomerDbRow = Prisma.CustomerGetPayload<{ select: typeof customerSelect }>;

export interface ListCustomersParams {
  q?: string;
  page: number;
  pageSize: number;
  includeInactive?: boolean;
}

export interface CustomerInput {
  code: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  note?: string | null;
  limitPiutang?: number;
  limitTempo?: number;
  isActive?: boolean;
}

interface Stats {
  outstanding: number;
  totalSales: number;
  lastSaleAt: Date | null;
}

/** Satu query untuk semua customer yang tampil di halaman (hindari N+1). */
async function statsFor(ids: string[]): Promise<Map<string, Stats>> {
  const result = new Map<string, Stats>();
  if (ids.length === 0) return result;
  const sales = await db.sale.findMany({
    where: { customerId: { in: ids }, status: "COMPLETED" },
    select: { customerId: true, total: true, paidAmount: true, occurredAt: true },
  });
  for (const s of sales) {
    if (!s.customerId) continue;
    const stat = result.get(s.customerId) ?? {
      outstanding: 0,
      totalSales: 0,
      lastSaleAt: null,
    };
    stat.outstanding += Math.max(0, s.total - s.paidAmount);
    stat.totalSales += 1;
    if (!stat.lastSaleAt || s.occurredAt > stat.lastSaleAt) stat.lastSaleAt = s.occurredAt;
    result.set(s.customerId, stat);
  }
  return result;
}

const emptyStats = (): Stats => ({ outstanding: 0, totalSales: 0, lastSaleAt: null });

export async function listCustomers(params: ListCustomersParams, session: SessionUser) {
  const where: Prisma.CustomerWhereInput = {};
  if (session.role === "KASIR" || !params.includeInactive) where.isActive = true;
  if (params.q) {
    const q = params.q.trim();
    where.OR = [{ code: { contains: q } }, { name: { contains: q } }, { phone: { contains: q } }];
  }

  const [total, rows] = await Promise.all([
    db.customer.count({ where }),
    db.customer.findMany({
      where,
      select: customerSelect,
      orderBy: { name: "asc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
    }),
  ]);
  const stats = await statsFor(rows.map((r) => r.id));

  return {
    items: rows.map((r) =>
      toCustomerDto({
        c: r as CustomerRow,
        role: session.role,
        outstanding: stats.get(r.id)?.outstanding ?? 0,
        history: stats.get(r.id) ?? emptyStats(),
      })
    ),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}

export async function getCustomer(id: string, session: SessionUser) {
  const row = await db.customer.findUnique({ where: { id }, select: customerSelect });
  if (!row) throw AppError.notFound("Pelanggan tidak ditemukan");
  const stats = (await statsFor([id])).get(id) ?? emptyStats();
  return toCustomerDto({
    c: row as CustomerRow,
    role: session.role,
    outstanding: stats.outstanding,
    history: stats,
  });
}

export async function createCustomer(input: CustomerInput) {
  const dup = await db.customer.findUnique({ where: { code: input.code } });
  if (dup) throw new AppError("ALREADY_EXISTS", `Kode pelanggan ${input.code} sudah dipakai`);
  const row = await db.customer.create({
    data: {
      code: input.code,
      name: input.name,
      phone: input.phone ?? null,
      address: input.address ?? null,
      note: input.note ?? null,
      limitPiutang: input.limitPiutang ?? 0,
      limitTempo: input.limitTempo ?? 0,
      isActive: input.isActive ?? true,
    },
    select: { id: true },
  });
  return row.id;
}

export async function updateCustomer(id: string, input: Partial<Omit<CustomerInput, "code">>) {
  const found = await db.customer.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw AppError.notFound("Pelanggan tidak ditemukan");
  await db.customer.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.limitPiutang !== undefined ? { limitPiutang: input.limitPiutang } : {}),
      ...(input.limitTempo !== undefined ? { limitTempo: input.limitTempo } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
  });
}

/** Soft-delete: pelanggan tetap di DB agar riwayat transaksi tidak putus. */
export async function deleteCustomer(id: string): Promise<{ id: string; isActive: false }> {
  const found = await db.customer.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw AppError.notFound("Pelanggan tidak ditemukan");
  await db.customer.update({ where: { id }, data: { isActive: false } });
  return { id, isActive: false };
}

// ---------------------------------------------------------------------------
// Harga khusus pelanggan (§3.4)
// ---------------------------------------------------------------------------

export async function getCustomerPrices(id: string) {
  const customer = await db.customer.findUnique({
    where: { id },
    select: {
      id: true,
      prices: {
        select: {
          id: true,
          productId: true,
          minQty: true,
          minQtyBase: true,
          priceAmount: true,
          note: true,
          unit: { select: { id: true, code: true } },
          product: { select: { name: true } },
        },
        orderBy: [{ productId: "asc" }, { minQtyBase: "asc" }],
      },
    },
  });
  if (!customer) throw AppError.notFound("Pelanggan tidak ditemukan");
  return {
    prices: customer.prices.map((p) => ({
      id: p.id,
      productId: p.productId,
      product: p.product.name,
      unitId: p.unit.id,
      unitCode: p.unit.code,
      minQty: p.minQty,
      minQtyBase: p.minQtyBase,
      priceAmount: p.priceAmount,
      note: p.note,
    })),
  };
}

export async function replaceCustomerPrices(args: {
  customerId: string;
  prices: {
    productId: string;
    unitCode: string;
    minQty: number;
    priceAmount: number;
    note?: string | null;
  }[];
  reason?: string;
  session: SessionUser;
}) {
  const { customerId, prices, reason, session } = args;
  const before = await getCustomerPrices(customerId);

  await withTx(async (tx) => {
    const customer = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!customer) throw AppError.notFound("Pelanggan tidak ditemukan");

    const productIds = [...new Set(prices.map((p) => p.productId))];
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        baseUnit: { select: { id: true, code: true } },
        units: { select: { unitId: true, factor: true, unit: { select: { id: true, code: true } } } },
      },
    });
    const byId = new Map(products.map((p) => [p.id, p]));

    await tx.customerPrice.deleteMany({ where: { customerId } });
    for (const p of prices) {
      const product = byId.get(p.productId);
      if (!product) {
        throw new AppError("VALIDATION_ERROR", `Produk ${p.productId} tidak ditemukan`, {
          fields: { productId: "produk tidak ditemukan" },
        });
      }
      const candidates = [
        { unitId: product.baseUnit.id, code: product.baseUnit.code, factor: 1 },
        ...product.units.map((u) => ({
          unitId: u.unit.id,
          code: u.unit.code,
          factor: u.factor,
        })),
      ];
      const unit = candidates.find((u) => u.code.toUpperCase() === p.unitCode.toUpperCase());
      if (!unit || unit.factor < 1) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Satuan ${p.unitCode} bukan satuan produk ini`,
          { fields: { unitCode: "satuan tidak valid" } }
        );
      }
      await tx.customerPrice.create({
        data: {
          customerId,
          productId: p.productId,
          unitId: unit.unitId,
          minQty: p.minQty,
          minQtyBase: p.minQty * unit.factor,
          priceAmount: p.priceAmount,
          note: p.note ?? null,
        },
      });
    }
  });

  const after = await getCustomerPrices(customerId);
  await audit({
    actor: session,
    action: "CUSTOMER_PRICE_CHANGED",
    entityType: "Customer",
    entityId: customerId,
    detail: { customerId, before: before.prices, after: after.prices, reason: reason ?? null },
  });
  return after;
}
