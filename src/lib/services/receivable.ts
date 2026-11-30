// lib/services/receivable.ts (M9) — piutang: list/summary/detail + terima bayar.
// Semua fungsi menolak KASIR (permission receivable.view / receivable.receive).

import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has } from "@/lib/permissions";
import { calcReceivable } from "@/lib/domain/receivable";
import { db } from "./db";
import { addPayment, type PaymentInput } from "./sale";

const receivableSaleSelect = {
  id: true,
  code: true,
  customerId: true,
  customerName: true,
  paymentType: true,
  status: true,
  total: true,
  paidAmount: true,
  dueDate: true,
  occurredAt: true,
  customer: { select: { id: true, name: true, limitPiutang: true, limitTempo: true } },
  payments: {
    select: {
      id: true,
      amount: true,
      method: true,
      kind: true,
      occurredAt: true,
      receivedAt: true,
      note: true,
      creator: { select: { id: true, name: true } },
    },
    orderBy: { occurredAt: "desc" },
  },
} satisfies Prisma.SaleSelect;

type SaleRow = Prisma.SaleGetPayload<{ select: typeof receivableSaleSelect }>;

export interface ReceivablePaymentDto {
  id: string;
  amount: number;
  method: string;
  kind: string;
  occurredAt: string;
  receivedAt: string;
  receiver: { id: string; name: string };
  note: string | null;
}

export interface ReceivableDto {
  saleId: string;
  code: string;
  customerId: string | null;
  customer: string | null;
  total: number;
  paid: number;
  remaining: number;
  dueDate: string | null;
  isOverdue: boolean;
  daysOverdue: number;
  payments: ReceivablePaymentDto[];
}

export interface ReceivableSummary {
  totalReceivable: number;
  overdue: number;
  byCustomer: {
    customerId: string;
    name: string;
    outstanding: number;
    oldestDueDate: string | null;
  }[];
}

function assertView(session: SessionUser): void {
  if (!has(session.role, "receivable.view")) {
    throw new AppError("PERMISSION_DENIED", "Hanya Admin/Owner yang dapat melihat piutang");
  }
}

function assertReceive(session: SessionUser): void {
  if (!has(session.role, "receivable.receive")) {
    throw new AppError("PERMISSION_DENIED", "Hanya Admin/Owner yang dapat menerima pembayaran");
  }
}

function startOfDay(date: string): Date {
  return new Date(`${date}T00:00:00.000`);
}

function endOfDay(date: string): Date {
  return new Date(`${date}T23:59:59.999`);
}

function toDto(row: SaleRow, now = new Date()): ReceivableDto {
  const calc = calcReceivable({
    total: row.total,
    paid: row.paidAmount,
    dueDate: row.dueDate,
    now,
  });
  return {
    saleId: row.id,
    code: row.code,
    customerId: row.customerId,
    customer: row.customerName ?? row.customer?.name ?? null,
    total: calc.total,
    paid: calc.paid,
    remaining: calc.remaining,
    dueDate: row.dueDate ? row.dueDate.toISOString() : null,
    isOverdue: calc.isOverdue,
    daysOverdue: calc.daysOverdue,
    payments: row.payments.map((p) => ({
      id: p.id,
      amount: p.amount,
      method: p.method,
      kind: p.kind,
      occurredAt: p.occurredAt.toISOString(),
      receivedAt: p.receivedAt.toISOString(),
      receiver: p.creator,
      note: p.note,
    })),
  };
}

async function fetchRows(params: {
  customerId?: string;
  from?: string;
  to?: string;
}): Promise<SaleRow[]> {
  const where: Prisma.SaleWhereInput = {
    paymentType: "TEMPO",
    status: "COMPLETED",
  };
  if (params.customerId) where.customerId = params.customerId;
  if (params.from || params.to) {
    where.occurredAt = {
      ...(params.from ? { gte: startOfDay(params.from) } : {}),
      ...(params.to ? { lte: endOfDay(params.to) } : {}),
    };
  }
  return db.sale.findMany({ where, select: receivableSaleSelect, orderBy: { dueDate: "asc" } });
}

function summarize(rows: SaleRow[], now = new Date()): ReceivableSummary {
  let totalReceivable = 0;
  let overdue = 0;
  const byCustomer = new Map<string, ReceivableSummary["byCustomer"][number]>();

  for (const row of rows) {
    const calc = calcReceivable({
      total: row.total,
      paid: row.paidAmount,
      dueDate: row.dueDate,
      now,
    });
    if (calc.remaining <= 0) continue;
    totalReceivable += calc.remaining;
    if (calc.isOverdue) overdue += calc.remaining;

    const key = row.customerId ?? "";
    const entry =
      byCustomer.get(key) ?? {
        customerId: key,
        name: row.customerName ?? row.customer?.name ?? "Tanpa nama",
        outstanding: 0,
        oldestDueDate: null,
      };
    entry.outstanding += calc.remaining;
    if (row.dueDate && (!entry.oldestDueDate || row.dueDate.toISOString() < entry.oldestDueDate)) {
      entry.oldestDueDate = row.dueDate.toISOString();
    }
    byCustomer.set(key, entry);
  }

  return {
    totalReceivable,
    overdue,
    byCustomer: [...byCustomer.values()].filter((c) => c.outstanding > 0),
  };
}

export async function listReceivables(
  params: {
    page: number;
    pageSize: number;
    customerId?: string;
    status?: "open" | "overdue";
    from?: string;
    to?: string;
  },
  session: SessionUser
) {
  assertView(session);
  const rows = await fetchRows(params);
  const all = rows
    .map((r) => toDto(r))
    .filter((r) => r.remaining > 0)
    .filter((r) => (params.status === "overdue" ? r.isOverdue : true));
  return {
    items: all.slice((params.page - 1) * params.pageSize, params.page * params.pageSize),
    summary: summarize(rows),
    total: all.length,
    page: params.page,
    pageSize: params.pageSize,
  };
}

export async function receivableSummary(session: SessionUser, asOf?: string) {
  assertView(session);
  const now = asOf ? new Date(asOf) : new Date();
  if (Number.isNaN(now.getTime())) {
    throw new AppError("VALIDATION_ERROR", "asOf tidak valid", { fields: { asOf: "ISO 8601" } });
  }
  return summarize(await fetchRows({}), now);
}

export async function customerReceivable(customerId: string, session: SessionUser) {
  assertView(session);
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { id: true, name: true, code: true, limitPiutang: true, limitTempo: true },
  });
  if (!customer) throw AppError.notFound("Pelanggan tidak ditemukan");
  const rows = await fetchRows({ customerId });
  const items = rows.map((r) => toDto(r));
  return {
    customer,
    summary: summarize(rows),
    items,
  };
}

export async function saleReceivable(saleId: string, session: SessionUser) {
  assertView(session);
  const row = await db.sale.findUnique({
    where: { id: saleId },
    select: receivableSaleSelect,
  });
  if (!row) throw AppError.notFound("Transaksi tidak ditemukan");
  return toDto(row);
}

/**
 * Satu path `/api/receivables/:id` untuk dua entitas (customerId atau saleId).
 * Tidak boleh memakai dua folder dinamis sejajar di Next.js.
 */
export async function receivableByAnyId(id: string, session: SessionUser) {
  assertView(session);
  const customer = await db.customer.findUnique({ where: { id }, select: { id: true } });
  if (customer) return { kind: "customer" as const, data: await customerReceivable(id, session) };

  const sale = await db.sale.findUnique({ where: { id }, select: { id: true } });
  if (!sale) throw AppError.notFound("Pelanggan atau transaksi tidak ditemukan");
  return { kind: "sale" as const, data: await saleReceivable(id, session) };
}

/** Riwayat pembayaran (filter saleId atau customerId) — ADMIN+ saja. */
export async function paymentHistory(
  params: { page: number; pageSize: number; saleId?: string; customerId?: string },
  session: SessionUser
) {
  assertView(session);
  const where: Prisma.PaymentWhereInput = {};
  if (params.saleId) where.saleId = params.saleId;
  if (params.customerId) where.customerId = params.customerId;

  const [total, rows] = await Promise.all([
    db.payment.count({ where }),
    db.payment.findMany({
      where,
      select: {
        id: true,
        saleId: true,
        customerId: true,
        amount: true,
        method: true,
        kind: true,
        occurredAt: true,
        receivedAt: true,
        note: true,
        creator: { select: { id: true, name: true } },
      },
      orderBy: { occurredAt: "desc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
    }),
  ]);

  return {
    items: rows.map((p) => ({
      id: p.id,
      saleId: p.saleId,
      customerId: p.customerId,
      amount: p.amount,
      method: p.method,
      kind: p.kind,
      occurredAt: p.occurredAt.toISOString(),
      receivedAt: p.receivedAt.toISOString(),
      receiver: p.creator,
      note: p.note,
    })),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}

/** Alias endpoint /api/receivables/:saleId/payments — logika sama dengan /sales/:id/payments. */
export async function receivePayment(args: {
  saleId: string;
  input: PaymentInput;
  session: SessionUser;
}) {
  assertReceive(args.session);
  return addPayment(args);
}
