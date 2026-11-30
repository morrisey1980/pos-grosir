// lib/services/report.ts (M11) — laporan penjualan/stok/top products + laba (OWNER).
// Proyeksi di sini: costPrice/cogs/profit HANYA dibentuk untuk OWNER.

import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has } from "@/lib/permissions";
import { db } from "./db";
import { stockReport as buildStockReport } from "./stock";

export interface ReportParams {
  period?: "daily" | "monthly" | "total";
  from: string;
  to: string;
  groupBy?: "cashier" | "customer" | "product";
  customerId?: string;
  cashierId?: string;
}

interface ReportRow {
  key: string;
  label: string;
  transactionCount: number;
  gross: number;
  discount: number;
  net: number;
  cash: number;
  credit: number;
}

interface ReportTotals {
  transactionCount: number;
  gross: number;
  discount: number;
  net: number;
  cash: number;
  credit: number;
}

function startOfDay(date: string): Date {
  return new Date(`${date}T00:00:00.000`);
}

function endOfDay(date: string): Date {
  return new Date(`${date}T23:59:59.999`);
}

function assertSalesAccess(session: SessionUser): void {
  if (!has(session.role, "report.sales") && !has(session.role, "report.sales.self")) {
    throw new AppError("PERMISSION_DENIED", "Anda tidak memiliki akses laporan penjualan");
  }
}

function assertOwner(session: SessionUser): void {
  if (!has(session.role, "report.profit")) {
    throw new AppError("PERMISSION_DENIED", "Laporan laba/rugi hanya untuk Owner");
  }
}

function emptyTotals(): ReportTotals {
  return { transactionCount: 0, gross: 0, discount: 0, net: 0, cash: 0, credit: 0 };
}

const salesForReportSelect = {
  id: true,
  code: true,
  createdBy: true,
  customerId: true,
  customerName: true,
  paymentType: true,
  status: true,
  subtotal: true,
  lineDiscount: true,
  globalDiscount: true,
  total: true,
  occurredAt: true,
  creator: { select: { id: true, name: true } },
  items: {
    select: { productId: true, productName: true, qtyBase: true, total: true },
  },
} satisfies Prisma.SaleSelect;

function saleWhere(params: ReportParams, session: SessionUser): Prisma.SaleWhereInput {
  const where: Prisma.SaleWhereInput = {
    status: "COMPLETED",
    occurredAt: {
      ...(params.from ? { gte: startOfDay(params.from) } : {}),
      ...(params.to ? { lte: endOfDay(params.to) } : {}),
    },
  };
  // KASIR selalu dipaksa ke transaksinya sendiri, berapa pun cashierId dari query.
  if (session.role === "KASIR") where.createdBy = session.userId;
  else if (params.cashierId) where.createdBy = params.cashierId;
  if (params.customerId) where.customerId = params.customerId;
  return where;
}

export async function salesReport(params: ReportParams, session: SessionUser): Promise<{
  rows: ReportRow[];
  totals: ReportTotals;
  scope: "self" | "all";
}> {
  assertSalesAccess(session);
  if (session.role === "KASIR") {
    const days =
      (endOfDay(params.to).getTime() - startOfDay(params.from).getTime()) / 86_400_000;
    if (days > 1) {
      throw new AppError("SCOPE_DENIED", "Kasir hanya dapat melihat laporan maksimal 1 hari");
    }
  }

  const sales = await db.sale.findMany({
    where: saleWhere(params, session),
    select: salesForReportSelect,
    orderBy: { occurredAt: "desc" },
  });

  const bucket = new Map<string, ReportRow & { saleIds: Set<string> }>();
  const totals = emptyTotals();
  const push = (key: string, label: string, saleId: string, values: Omit<ReportRow, "key" | "label" | "transactionCount">) => {
    const row =
      bucket.get(key) ??
      { key, label, saleIds: new Set<string>(), transactionCount: 0, gross: 0, discount: 0, net: 0, cash: 0, credit: 0 };
    row.saleIds.add(saleId);
    row.gross += values.gross;
    row.discount += values.discount;
    row.net += values.net;
    row.cash += values.cash;
    row.credit += values.credit;
    bucket.set(key, row);
  };

  for (const sale of sales) {
    const values = {
      gross: sale.subtotal,
      discount: sale.lineDiscount + sale.globalDiscount,
      net: sale.total,
      cash: sale.paymentType === "TUNAI" ? sale.total : 0,
      credit: sale.paymentType === "TEMPO" ? sale.total : 0,
    };
    totals.gross += values.gross;
    totals.discount += values.discount;
    totals.net += values.net;
    totals.cash += values.cash;
    totals.credit += values.credit;

    const groupBy = params.groupBy ?? "cashier";
    if (groupBy === "customer") {
      const key = sale.customerId ?? "";
      push(key, sale.customerName ?? "Tanpa pelanggan", sale.id, values);
    } else if (groupBy === "product") {
      for (const item of sale.items) {
        push(item.productId, item.productName, sale.id, {
          ...values,
          gross: item.total,
          net: item.total,
          discount: 0,
          cash: 0,
          credit: 0,
        });
      }
    } else {
      push(sale.createdBy, sale.creator.name, sale.id, values);
    }
  }

  const rows = [...bucket.values()]
    .map(({ saleIds, ...row }) => ({ ...row, transactionCount: saleIds.size }))
    .sort((a, b) => b.net - a.net);
  totals.transactionCount = sales.length;
  return { rows, totals, scope: session.role === "KASIR" ? "self" : "all" };
}

export async function topProducts(params: ReportParams, session: SessionUser) {
  if (!has(session.role, "report.sales")) {
    throw new AppError("PERMISSION_DENIED", "Hanya Admin/Owner yang dapat melihat laporan ini");
  }
  const items = await db.saleItem.findMany({
    where: {
      sale: {
        status: "COMPLETED",
        occurredAt: { gte: startOfDay(params.from), lte: endOfDay(params.to) },
        ...(session.role === "KASIR" ? { createdBy: session.userId } : {}),
      },
    },
    select: { productId: true, productName: true, qtyBase: true, total: true, saleId: true },
  });
  const bucket = new Map<string, { productId: string; label: string; qty: number; revenue: number; saleIds: Set<string> }>();
  for (const item of items) {
    const row =
      bucket.get(item.productId) ??
      { productId: item.productId, label: item.productName, qty: 0, revenue: 0, saleIds: new Set<string>() };
    row.qty += item.qtyBase;
    row.revenue += item.total;
    row.saleIds.add(item.saleId);
    bucket.set(item.productId, row);
  }
  return {
    rows: [...bucket.values()]
      .map(({ saleIds, ...row }) => ({ ...row, transactionCount: saleIds.size }))
      .sort((a, b) => b.revenue - a.revenue),
  };
}

export function stockReport(session: SessionUser) {
  return buildStockReport(session);
}

export interface ProfitRow {
  productId: string;
  label: string;
  qty: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPct: number;
}

/** ⚠️ OWNER only — satu-satunya tempat costPrice snapshot dibaca untuk laporan. */
export async function profitReport(
  params: ReportParams,
  session: SessionUser
): Promise<{ rows: ProfitRow[]; totals: Omit<ProfitRow, "productId" | "label"> }> {
  assertOwner(session);
  const items = await db.saleItem.findMany({
    where: {
      sale: {
        status: "COMPLETED",
        occurredAt: { gte: startOfDay(params.from), lte: endOfDay(params.to) },
      },
    },
    select: { productId: true, productName: true, qtyBase: true, total: true, costPrice: true },
  });

  const bucket = new Map<string, ProfitRow>();
  for (const item of items) {
    const row =
      bucket.get(item.productId) ??
      {
        productId: item.productId,
        label: item.productName,
        qty: 0,
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        marginPct: 0,
      };
    row.qty += item.qtyBase;
    row.revenue += item.total;
    row.cogs += item.costPrice * item.qtyBase;
    bucket.set(item.productId, row);
  }
  const rows = [...bucket.values()].map((row) => ({
    ...row,
    grossProfit: row.revenue - row.cogs,
    marginPct: row.revenue > 0 ? Math.round(((row.revenue - row.cogs) / row.revenue) * 10_000) / 100 : 0,
  }));

  const totals = rows.reduce(
    (acc, row) => {
      acc.qty += row.qty;
      acc.revenue += row.revenue;
      acc.cogs += row.cogs;
      acc.grossProfit += row.grossProfit;
      return acc;
    },
    { qty: 0, revenue: 0, cogs: 0, grossProfit: 0, marginPct: 0 }
  );
  totals.marginPct =
    totals.revenue > 0 ? Math.round((totals.grossProfit / totals.revenue) * 10_000) / 100 : 0;

  return { rows, totals };
}
