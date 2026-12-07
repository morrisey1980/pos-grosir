// lib/services/purchase.ts (M10) — stok masuk dari supplier (atomic) + audit.
// Nilai beli (unitCost/totalCost) hanya keluar lewat toPurchaseDto untuk OWNER.

import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has, type Role } from "@/lib/permissions";
import { roundRupiah } from "@/lib/domain/money";
import {
  toPurchaseDto,
  type PurchaseDto,
  type PurchaseItemRow,
} from "@/lib/serialize/purchase";
import {
  purchaseItemBaseSelect,
  purchaseItemOwnerSelect,
} from "@/lib/serialize/select";
import { db, withTx, type Tx } from "./db";
import { audit } from "./audit";
import { applyMovement } from "./stock";

const purchaseSelect = {
  id: true,
  code: true,
  supplierId: true,
  status: true,
  totalCost: true,
  receivedAt: true,
  note: true,
  userId: true,
  supplier: { select: { id: true, name: true } },
  creator: { select: { id: true, name: true } },
} satisfies Prisma.PurchaseSelect;

function assertStockIn(session: SessionUser): void {
  if (!has(session.role, "stock.in")) {
    throw new AppError("PERMISSION_DENIED", "Hanya Admin/Owner yang dapat mengelola stok masuk");
  }
}

function itemSelect(role: Role) {
  return has(role, "cost.view") ? purchaseItemOwnerSelect : purchaseItemBaseSelect;
}

async function fetch(id: string, role: Role): Promise<PurchaseDto> {
  const row = await db.purchase.findUnique({
    where: { id },
    select: { ...purchaseSelect, items: { select: itemSelect(role) } },
  });
  if (!row) throw AppError.notFound("Pembelian tidak ditemukan");
  return toPurchaseDto({
    p: row,
    items: row.items as PurchaseItemRow[],
    role,
    creatorName: row.creator.name,
  });
}

function startOfDay(date: string): Date {
  return new Date(`${date}T00:00:00.000`);
}

function endOfDay(date: string): Date {
  return new Date(`${date}T23:59:59.999`);
}

function purchaseCode(receivedAt: Date): string {
  const ymd = receivedAt.toISOString().slice(0, 10).replace(/-/g, "");
  return `SM-${ymd}-${randomBytes(3).toString("hex").slice(0, 4).toUpperCase()}`;
}

export interface PurchaseItemInput {
  productId: string;
  unitCode: string;
  qtyUnit: number;
  /** harga per unitCode yang dipesan (§3.5 contoh: 10 karton × 375.000) */
  unitCost: number;
}

export interface CreatePurchaseInput {
  supplierId: string;
  receivedAt?: string;
  note?: string | null;
  items: PurchaseItemInput[];
}

const productSelect = {
  id: true,
  name: true,
  isActive: true,
  baseUnit: { select: { id: true, code: true } },
  units: {
    select: { unitId: true, factor: true, unit: { select: { id: true, code: true } } },
  },
} satisfies Prisma.ProductSelect;

type PurchaseProduct = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

function unitOf(p: PurchaseProduct, code: string) {
  const candidates = [
    { unitId: p.baseUnit.id, code: p.baseUnit.code, factor: 1 },
    ...p.units.map((u) => ({ unitId: u.unit.id, code: u.unit.code, factor: u.factor })),
  ];
  const found = candidates.find((u) => u.code.toUpperCase() === code.toUpperCase());
  if (!found || found.factor < 1) return null;
  return found;
}

/** Buat pembelian sekaligus terima barang (status RECEIVED). */
export async function createPurchase(
  input: CreatePurchaseInput,
  session: SessionUser
): Promise<PurchaseDto> {
  assertStockIn(session);
  const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
  if (Number.isNaN(receivedAt.getTime())) {
    throw new AppError("VALIDATION_ERROR", "receivedAt tidak valid", {
      fields: { receivedAt: "ISO 8601" },
    });
  }

  const purchaseId = await withTx(async (tx: Tx) => {
    const supplier = await tx.supplier.findUnique({
      where: { id: input.supplierId },
      select: { id: true, isActive: true },
    });
    if (!supplier || !supplier.isActive) {
      throw new AppError("VALIDATION_ERROR", "Supplier tidak ditemukan atau tidak aktif", {
        fields: { supplierId: "supplier tidak aktif" },
      });
    }

    const productIds = [...new Set(input.items.map((i) => i.productId))];
    const products = await tx.product.findMany({ where: { id: { in: productIds } }, select: productSelect });
    const byId = new Map(products.map((p) => [p.id, p]));

    const prepared = input.items.map((item, index) => {
      const product = byId.get(item.productId);
      if (!product || !product.isActive) {
        throw new AppError("VALIDATION_ERROR", `Produk baris ${index + 1} tidak ditemukan`, {
          fields: { [`items[${index}].productId`]: "produk tidak aktif" },
        });
      }
      const unit = unitOf(product, item.unitCode);
      if (!unit) {
        throw new AppError("VALIDATION_ERROR", `Satuan ${item.unitCode} bukan satuan produk ini`, {
          fields: { [`items[${index}].unitCode`]: "satuan tidak valid" },
        });
      }
      return {
        product,
        unit,
        qtyUnit: item.qtyUnit,
        qtyBase: item.qtyUnit * unit.factor,
        unitCost: item.unitCost,
        total: item.qtyUnit * item.unitCost,
      };
    });

    let code = purchaseCode(receivedAt);
    for (let attempt = 0; attempt < 5; attempt++) {
      const taken = await tx.purchase.findUnique({ where: { code } });
      if (!taken) break;
      code = purchaseCode(receivedAt);
      if (attempt === 4) throw new AppError("ALREADY_EXISTS", "Gagal membuat kode pembelian unik");
    }

    const totalCost = prepared.reduce((a, i) => a + i.total, 0);
    const purchase = await tx.purchase.create({
      data: {
        code,
        supplierId: input.supplierId,
        status: "RECEIVED",
        totalCost,
        receivedAt,
        note: input.note ?? null,
        userId: session.userId,
      },
      select: { id: true },
    });

    for (const item of prepared) {
      await tx.purchaseItem.create({
        data: {
          purchaseId: purchase.id,
          productId: item.product.id,
          unitId: item.unit.unitId,
          qtyUnit: item.qtyUnit,
          unitFactor: item.unit.factor,
          qtyBase: item.qtyBase,
          unitCost: item.unitCost,
          total: item.total,
        },
      });
      await applyMovement(tx, {
        productId: item.product.id,
        type: "PURCHASE",
        qtyDelta: item.qtyBase,
        unitId: item.unit.unitId,
        refType: "Purchase",
        refId: purchase.id,
        note: input.note ?? null,
        userId: session.userId,
        productName: item.product.name,
        baseUnitCode: item.product.baseUnit.code,
      });
      await tx.product.update({
        where: { id: item.product.id },
        data: { lastCostPrice: roundRupiah(item.unitCost / item.unit.factor) },
      });
    }

    return purchase.id;
  });

  await audit({
    actor: session,
    action: "PURCHASE_RECEIVED",
    entityType: "Purchase",
    entityId: purchaseId,
    detail: {
      purchaseId,
      supplierId: input.supplierId,
      receivedAt: receivedAt.toISOString(),
      itemCount: input.items.length,
      note: input.note ?? null,
    },
  });

  return fetch(purchaseId, session.role);
}

export async function listPurchases(
  params: {
    page: number;
    pageSize: number;
    supplierId?: string;
    status?: "DRAFT" | "RECEIVED";
    from?: string;
    to?: string;
  },
  session: SessionUser
) {
  assertStockIn(session);
  const where: Prisma.PurchaseWhereInput = {};
  if (params.supplierId) where.supplierId = params.supplierId;
  if (params.status) where.status = params.status;
  if (params.from || params.to) {
    where.receivedAt = {
      ...(params.from ? { gte: startOfDay(params.from) } : {}),
      ...(params.to ? { lte: endOfDay(params.to) } : {}),
    };
  }
  const [total, rows] = await Promise.all([
    db.purchase.count({ where }),
    db.purchase.findMany({
      where,
      select: { ...purchaseSelect, items: { select: itemSelect(session.role) } },
      orderBy: { receivedAt: "desc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
    }),
  ]);
  return {
    items: rows.map((r) =>
      toPurchaseDto({
        p: r,
        items: r.items as PurchaseItemRow[],
        role: session.role,
        creatorName: r.creator.name,
      })
    ),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}

export async function getPurchase(id: string, session: SessionUser) {
  assertStockIn(session);
  return fetch(id, session.role);
}

/** Terima pembelian DRAFT yang sudah tersimpan (jalan alternatif create → RECEIVED). */
export async function receivePurchase(id: string, session: SessionUser) {
  assertStockIn(session);
  const purchaseId = await withTx(async (tx: Tx) => {
    const purchase = await tx.purchase.findUnique({
      where: { id },
      select: { id: true, status: true, note: true, supplierId: true, receivedAt: true },
    });
    if (!purchase) throw AppError.notFound("Pembelian tidak ditemukan");
    if (purchase.status === "RECEIVED") {
      throw new AppError("ALREADY_EXISTS", "Pembelian sudah diterima");
    }
    const items = await tx.purchaseItem.findMany({ where: { purchaseId: id } });
    for (const item of items) {
      await applyMovement(tx, {
        productId: item.productId,
        type: "PURCHASE",
        qtyDelta: item.qtyBase,
        unitId: item.unitId,
        refType: "Purchase",
        refId: id,
        note: purchase.note ?? null,
        userId: session.userId,
      });
      await tx.product.update({
        where: { id: item.productId },
        data: { lastCostPrice: roundRupiah(item.unitCost / item.unitFactor) },
      });
    }
    await tx.purchase.update({
      where: { id },
      data: { status: "RECEIVED", receivedAt: new Date() },
    });
    return id;
  });
  await audit({
    actor: session,
    action: "PURCHASE_RECEIVED",
    entityType: "Purchase",
    entityId: purchaseId,
    detail: { purchaseId, supplierId: null, receivedVia: "receive" },
  });
  return fetch(purchaseId, session.role);
}
