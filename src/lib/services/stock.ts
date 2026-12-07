// lib/services/stock.ts (M8) — ledger StockMovement (append-only) + cache stockBase.
// Seluruh perubahan stok lewat applyMovement DALAM transaksi (agar tidak negatif).

import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has } from "@/lib/permissions";
import type { StockMovementType } from "@/lib/domain/types";
import { db, withTx, type Tx } from "./db";
import { audit } from "./audit";

export interface ApplyMovementArgs {
  productId: string;
  type: StockMovementType;
  /** positif masuk, negatif keluar (satuan dasar) */
  qtyDelta: number;
  unitId?: string | null;
  refType?: string | null;
  refId?: string | null;
  note?: string | null;
  userId: string;
  /** true = stok boleh jadi minus (opname & sync offline, §5.6) */
  allowNegative?: boolean;
  /** untuk pesan error */
  productName?: string;
  baseUnitCode?: string;
}

export interface ApplyMovementResult {
  movementId: string;
  balanceAfter: number;
}

/**
 * Terapkan satu gerakan stok pada transaksi berjalan.
 * Atomic: UPDATE bersyarat (stok tidak akan turun di bawah 0 kecuali allowNegative)
 * + INSERT StockMovement dengan balanceAfter snapshot.
 */
export async function applyMovement(
  tx: Tx,
  args: ApplyMovementArgs
): Promise<ApplyMovementResult> {
  const { productId, qtyDelta } = args;

  const where: Prisma.ProductWhereInput = { id: productId };
  if (!args.allowNegative && qtyDelta < 0) {
    where.stockBase = { gte: -qtyDelta }; // saldo cukup untuk keluar
  }

  const updated = await tx.product.updateMany({
    where,
    data: { stockBase: { increment: qtyDelta } },
  });

  if (updated.count === 0) {
    const p = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, stockBase: true, baseUnit: { select: { code: true } } },
    });
    if (!p) throw AppError.notFound("Produk tidak ditemukan");
    const unit = (args.baseUnitCode ?? p.baseUnit.code).toLowerCase();
    throw new AppError(
      "STOCK_INSUFFICIENT",
      `Stok ${p.name} tersisa ${p.stockBase} ${unit}`
    );
  }

  const p = await tx.product.findUniqueOrThrow({
    where: { id: productId },
    select: { stockBase: true },
  });

  const movement = await tx.stockMovement.create({
    data: {
      productId,
      type: args.type,
      qtyDelta,
      balanceAfter: p.stockBase,
      unitId: args.unitId ?? null,
      refType: args.refType ?? null,
      refId: args.refId ?? null,
      note: args.note ?? null,
      userId: args.userId,
    },
  });

  return { movementId: movement.id, balanceAfter: p.stockBase };
}

// ---------------------------------------------------------------------------
// Laporan stok (§3.8)
// ---------------------------------------------------------------------------

export interface StockReportItem {
  productId: string;
  sku: string;
  name: string;
  stockBase: number;
  minStock: number;
  unit: string;
  belowMin: boolean;
  costPrice?: number; // OWNER only
  stockValue?: number; // OWNER only
}

export async function stockReport(session: SessionUser): Promise<{
  items: StockReportItem[];
  generatedAt: string;
  costValue?: number;
}> {
  const owner = has(session.role, "cost.view");
  const products = await db.product.findMany({
    where: { isActive: true },
    select: {
      id: true,
      sku: true,
      name: true,
      stockBase: true,
      minStock: true,
      baseUnit: { select: { code: true } },
      ...(owner ? { costPrice: true } : {}),
    },
    orderBy: { name: "asc" },
  });

  const items: StockReportItem[] = products.map((p) => {
    const item: StockReportItem = {
      productId: p.id,
      sku: p.sku,
      name: p.name,
      stockBase: p.stockBase,
      minStock: p.minStock,
      unit: p.baseUnit.code,
      belowMin: p.stockBase < p.minStock,
    };
    if (owner && "costPrice" in p) {
      item.costPrice = p.costPrice;
      item.stockValue = p.stockBase * p.costPrice;
    }
    return item;
  });

  const result: { items: StockReportItem[]; generatedAt: string; costValue?: number } = {
    items,
    generatedAt: new Date().toISOString(),
  };
  if (owner) result.costValue = items.reduce((a, i) => a + (i.stockValue ?? 0), 0);
  return result;
}

export async function lowStock() {
  const products = await db.product.findMany({
    where: { isActive: true },
    select: {
      id: true,
      sku: true,
      name: true,
      stockBase: true,
      minStock: true,
      baseUnit: { select: { code: true } },
    },
    orderBy: { stockBase: "asc" },
  });
  // filter per baris: stockBase < minStock
  return products
    .filter((p) => p.stockBase < p.minStock)
    .map((p) => ({
      productId: p.id,
      sku: p.sku,
      name: p.name,
      stockBase: p.stockBase,
      minStock: p.minStock,
      unit: p.baseUnit.code,
      shortfall: p.minStock - p.stockBase,
    }));
}

export async function movements(params: {
  productId?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}) {
  const where: Prisma.StockMovementWhereInput = {};
  if (params.productId) where.productId = params.productId;
  if (params.from || params.to) {
    where.createdAt = {
      ...(params.from ? { gte: new Date(params.from) } : {}),
      ...(params.to ? { lte: endOfDay(params.to) } : {}),
    };
  }
  const [total, rows] = await Promise.all([
    db.stockMovement.count({ where }),
    db.stockMovement.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
      select: {
        id: true,
        productId: true,
        product: { select: { sku: true, name: true, baseUnit: { select: { code: true } } } },
        type: true,
        qtyDelta: true,
        balanceAfter: true,
        refType: true,
        refId: true,
        note: true,
        createdAt: true,
        user: { select: { name: true } },
      },
    }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      productId: r.productId,
      sku: r.product.sku,
      productName: r.product.name,
      unit: r.product.baseUnit.code,
      type: r.type,
      qtyDelta: r.qtyDelta,
      balanceAfter: r.balanceAfter,
      refType: r.refType,
      refId: r.refId,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      user: { name: r.user.name },
    })),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}

function endOfDay(iso?: string): Date | undefined {
  if (!iso) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const d = new Date(`${iso}T23:59:59.999`);
    return d;
  }
  return new Date(iso);
}

export { endOfDay };

/** Opname / penyesuaian stok (ADMIN+) — §3.8. */
export async function adjustStock(args: {
  reason: string;
  adjustments: { productId: string; qtyBase: number }[];
  session: SessionUser;
}): Promise<{
  movements: { id: string; productId: string; type: string; qtyDelta: number; balanceAfter: number }[];
}> {
  const { reason, adjustments, session } = args;
  if (adjustments.length === 0) {
    throw new AppError("VALIDATION_ERROR", "adjustments wajib diisi", {
      fields: { adjustments: "minimal satu baris" },
    });
  }

  const results = await withTx(async (tx) => {
    const out: { id: string; productId: string; type: string; qtyDelta: number; balanceAfter: number }[] = [];
    for (const adj of adjustments) {
      if (!Number.isInteger(adj.qtyBase) || adj.qtyBase === 0) {
        throw new AppError("VALIDATION_ERROR", "qtyBase penyesuaian harus bilangan bulat ≠ 0", {
          fields: { qtyBase: "bulat ≠ 0" },
        });
      }
      const product = await tx.product.findUnique({
        where: { id: adj.productId },
        select: { id: true, name: true },
      });
      if (!product) throw AppError.notFound(`Produk ${adj.productId} tidak ditemukan`);

      // Opname boleh membuat saldo negatif bila kenyataan memang demikian
      const mv = await applyMovement(tx, {
        productId: adj.productId,
        type: "ADJUSTMENT",
        qtyDelta: adj.qtyBase,
        refType: "Adjustment",
        note: reason,
        userId: session.userId,
        allowNegative: true,
      });
      out.push({
        id: mv.movementId,
        productId: adj.productId,
        type: "ADJUSTMENT",
        qtyDelta: adj.qtyBase,
        balanceAfter: mv.balanceAfter,
      });
    }
    return out;
  });

  // Audit setiap baris opname (§4.4 STOCK_ADJUSTED)
  for (const mv of results) {
    await audit({
      actor: session,
      action: "STOCK_ADJUSTED",
      entityType: "Stock",
      entityId: mv.productId,
      detail: {
        productId: mv.productId,
        qtyDelta: mv.qtyDelta,
        balanceAfter: mv.balanceAfter,
        note: reason,
      },
    });
  }

  return { movements: results };
}
