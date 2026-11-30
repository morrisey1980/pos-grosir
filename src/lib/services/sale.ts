// lib/services/sale.ts (M7) — transaksi jual: harga server-side, MOQ, kredit, stok atomik.
// Semua tulisan lewat withTx. Role KASIR di-scope ke createdBy = dirinya.

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import type { Role } from "@/lib/permissions";
import type {
  CustomerPriceInput,
  PaymentMethod,
  PaymentType,
  PriceTierInput,
  SaleSource,
} from "@/lib/domain/types";
import { resolvePrice, lineTotal } from "@/lib/domain/pricing";
import {
  factorForCode,
  toBaseQty,
  type ProductUnitInfo,
} from "@/lib/domain/units";
import { checkMoq, checkPositiveQty } from "@/lib/domain/moq";
import {
  calcReceivable,
  dueDateFrom,
  isOverdue,
  validateReceipt,
} from "@/lib/domain/receivable";
import { formatRupiah } from "@/lib/domain/money";
import {
  toSaleDetailDto,
  type SaleItemRow,
  type SaleListItemDto,
} from "@/lib/serialize/sale";
import { saleItemSelect } from "@/lib/serialize/select";
import { db, withTx, type Tx } from "./db";
import { audit } from "./audit";
import { applyMovement } from "./stock";

// ---------------------------------------------------------------------------
// Kontrak input
// ---------------------------------------------------------------------------

export interface SaleItemInput {
  productId: string;
  unitCode: string;
  qtyUnit: number;
  /** preview client — SERVER yang menentukan qtyBase final */
  qtyBase?: number;
  discount?: number;
}

export interface InitialPaymentInput {
  id?: string;
  method: PaymentMethod;
  amount: number;
}

export interface CreateSaleInput {
  id: string;
  code: string;
  occurredAt: string;
  customerId?: string | null;
  paymentType: PaymentType;
  globalDiscount?: number;
  note?: string | null;
  items: SaleItemInput[];
  initialPayment?: InitialPaymentInput | null;
  /** dipakai jalur sync offline */
  source?: SaleSource;
  syncBatchId?: string | null;
  /** total preview client (opsional, tidak dipercaya) */
  total?: number;
}

export interface PaymentInput {
  id?: string;
  amount: number;
  method: PaymentMethod;
  occurredAt?: string;
  note?: string | null;
}

export interface ListSalesParams {
  page: number;
  pageSize: number;
  q?: string;
  from?: string;
  to?: string;
  cashierId?: string;
  customerId?: string;
  paymentType?: PaymentType;
  status?: "COMPLETED" | "VOIDED";
  scope?: "self" | "all";
}

// ---------------------------------------------------------------------------
// Select internal
// ---------------------------------------------------------------------------

const saleProductSelect = {
  id: true,
  sku: true,
  name: true,
  isActive: true,
  moqBase: true,
  minStock: true,
  stockBase: true,
  // dipakai HANYA untuk snapshot SaleItem.costPrice (profit Owner); tidak pernah
  // masuk DTO untuk role ≠ OWNER.
  costPrice: true,
  baseUnit: { select: { id: true, code: true } },
  units: {
    select: {
      unitId: true,
      factor: true,
      unit: { select: { id: true, code: true } },
    },
  },
  priceTiers: {
    where: { isActive: true },
    select: {
      unitId: true,
      minQty: true,
      minQtyBase: true,
      priceAmount: true,
      priority: true,
      unit: { select: { id: true, code: true } },
    },
  },
} satisfies Prisma.ProductSelect;

type SaleProduct = Prisma.ProductGetPayload<{ select: typeof saleProductSelect }>;

const saleCustomerSelect = {
  id: true,
  name: true,
  isActive: true,
  limitPiutang: true,
  limitTempo: true,
  prices: {
    select: {
      productId: true,
      unitId: true,
      minQty: true,
      minQtyBase: true,
      priceAmount: true,
      unit: { select: { id: true, code: true } },
    },
  },
} satisfies Prisma.CustomerSelect;

type SaleCustomer = Prisma.CustomerGetPayload<{ select: typeof saleCustomerSelect }>;

const saleDetailBaseSelect = {
  id: true,
  code: true,
  customerId: true,
  customerName: true,
  paymentType: true,
  status: true,
  source: true,
  subtotal: true,
  lineDiscount: true,
  globalDiscount: true,
  total: true,
  paidAmount: true,
  change: true,
  occurredAt: true,
  receivedAt: true,
  dueDate: true,
  createdBy: true,
  voidedAt: true,
  voidReason: true,
  printCount: true,
  note: true,
} satisfies Prisma.SaleSelect;

const saleListSelect = {
  ...saleDetailBaseSelect,
  creator: { select: { id: true, name: true } },
  _count: { select: { items: true } },
} satisfies Prisma.SaleSelect;

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

const iso = (d: Date | string | null | undefined): string | null =>
  d == null ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString();

function assertScope(session: SessionUser, ownerId: string, what: string): void {
  if (session.role === "KASIR" && ownerId !== session.userId) {
    throw new AppError("SCOPE_DENIED", `Anda hanya dapat mengakses ${what} milik sendiri`);
  }
}

function startOfDay(date: string): Date {
  return new Date(`${date}T00:00:00.000`);
}

function endOfDay(date: string): Date {
  return new Date(`${date}T23:59:59.999`);
}

function isUniqueError(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

function unitInfos(p: SaleProduct): ProductUnitInfo[] {
  return [
    { unitId: p.baseUnit.id, unitCode: p.baseUnit.code, factor: 1, isDefault: true },
    ...p.units.map((u) => ({
      unitId: u.unit.id,
      unitCode: u.unit.code,
      factor: u.factor,
      isDefault: false,
    })),
  ];
}

/** Tier/harga khusus usang boleh dilewati, tapi tidak boleh menggagalkan transaksi. */
function safeFactor(infos: ProductUnitInfo[], baseUnitId: string, code: string): number | null {
  try {
    return factorForCode(infos, baseUnitId, code);
  } catch {
    return null;
  }
}

interface PreparedItem {
  index: number;
  input: SaleItemInput;
  product: SaleProduct;
  unitId: string;
  unitCode: string;
  qtyBase: number;
  unitFactor: number;
  unitPrice: number;
  priceAmount: number;
  tierUnitId: string | null;
  discount: number;
  gross: number;
  net: number;
}

/** Validasi seluruh baris SEBELUM ada tulisan (fail-fast di dalam transaksi). */
function prepareItems(
  items: SaleItemInput[],
  products: Map<string, SaleProduct>,
  customer: SaleCustomer | null,
  fields: Record<string, string>
): PreparedItem[] {
  return items.map((item, index) => {
    const product = products.get(item.productId);
    if (!product || !product.isActive) {
      fields[`items[${index}].productId`] = "produk tidak ditemukan atau tidak aktif";
      throw new AppError("VALIDATION_ERROR", "Produk tidak ditemukan atau tidak aktif", {
        fields,
      });
    }
    if (!item.unitCode.trim()) {
      fields[`items[${index}].unitCode`] = "satuan wajib diisi";
      throw new AppError("VALIDATION_ERROR", "Satuan wajib diisi", { fields });
    }

    const infos = unitInfos(product);
    let factor: number;
    try {
      factor = factorForCode(infos, product.baseUnit.id, item.unitCode);
    } catch {
      fields[`items[${index}].unitCode`] = `satuan ${item.unitCode} bukan satuan produk ini`;
      throw new AppError("VALIDATION_ERROR", "Satuan tidak valid untuk produk ini", { fields });
    }

    const qtyBase = toBaseQty(item.qtyUnit, factor);
    const positive = checkPositiveQty(qtyBase, index);
    if (!positive.ok) {
      throw new AppError("VALIDATION_ERROR", positive.message ?? "Kuantitas tidak valid", {
        fields: { ...fields, ...positive.fields },
      });
    }
    const moq = checkMoq({
      qtyBase,
      moqBase: product.moqBase,
      productName: product.name,
      baseUnitCode: product.baseUnit.code,
      itemIndex: index,
    });
    if (!moq.ok) {
      throw new AppError("MOQ_VIOLATION", moq.message ?? "MOQ belum terpenuhi", {
        fields: { ...fields, ...moq.fields },
      });
    }

    const tiers: PriceTierInput[] = product.priceTiers.flatMap((t) => {
      const f = safeFactor(infos, product.baseUnit.id, t.unit.code);
      if (f === null) return [];
      return [
        {
          unitId: t.unitId,
          unitCode: t.unit.code,
          minQty: t.minQty,
          minQtyBase: t.minQtyBase,
          unitFactor: f,
          priceAmount: t.priceAmount,
          priority: t.priority,
        },
      ];
    });

    const customerPrices: CustomerPriceInput[] = (customer?.prices ?? [])
      .filter((cp) => cp.productId === product.id)
      .flatMap((cp) => {
        const f = safeFactor(infos, product.baseUnit.id, cp.unit.code);
        if (f === null) return [];
        return [
          {
            unitId: cp.unitId,
            unitCode: cp.unit.code,
            minQty: cp.minQty,
            minQtyBase: cp.minQtyBase,
            unitFactor: f,
            priceAmount: cp.priceAmount,
            productId: cp.productId,
          },
        ];
      });

    const resolved = resolvePrice({ tiers, customerPrices, qtyBase });
    if (resolved.priceAmount <= 0 || resolved.unitPrice <= 0) {
      fields[`items[${index}].productId`] = "produk belum memiliki harga jual aktif";
      throw new AppError("VALIDATION_ERROR", `Produk ${product.name} belum memiliki harga jual`, {
        fields,
      });
    }

    const unit = infos.find((u) => u.unitCode.toUpperCase() === item.unitCode.toUpperCase());
    // Harga tier dinyatakan per tierUnitId → konversi memakai faktor tier TERSEBUT,
    // bukan hasil pembagian priceAmount/unitPrice (bisa dibulatkan).
    const tierFactor = resolved.tierUnitId
      ? infos.find((u) => u.unitId === resolved.tierUnitId)?.factor ?? factor
      : factor;
    const discount = Math.max(0, item.discount ?? 0);
    const gross = lineTotal({
      priceAmount: resolved.priceAmount,
      unitFactor: tierFactor,
      qtyBase,
      discount: 0,
    });
    const net = lineTotal({
      priceAmount: resolved.priceAmount,
      unitFactor: tierFactor,
      qtyBase,
      discount,
    });

    return {
      index,
      input: item,
      product,
      unitId: unit?.unitId ?? product.baseUnit.id,
      unitCode: unit?.unitCode ?? product.baseUnit.code,
      qtyBase,
      unitFactor: factor,
      unitPrice: resolved.unitPrice,
      priceAmount: resolved.priceAmount,
      tierUnitId: resolved.tierUnitId,
      discount,
      gross,
      net,
    };
  });
}

/** Ambil DTO detail memakai serializer yang sudah ada (role-based projection). */
async function fetchDetail(saleId: string, role: Role) {
  const row = await db.sale.findUnique({
    where: { id: saleId },
    select: {
      ...saleDetailBaseSelect,
      creator: { select: { id: true, name: true } },
      items: { select: saleItemSelect(role) },
    },
  });
  if (!row) throw AppError.notFound("Transaksi tidak ditemukan");

  // serializer menaruh tierUnitCode dari field tierUnitId → kirim kode unit, bukan id.
  const tierIds = [
    ...new Set(row.items.map((i) => i.tierUnitId).filter((v): v is string => !!v)),
  ];
  const units = tierIds.length
    ? await db.unit.findMany({ where: { id: { in: tierIds } }, select: { id: true, code: true } })
    : [];
  const codeById = new Map(units.map((u) => [u.id, u.code]));
  const items = row.items.map((i) => ({
    ...i,
    tierUnitId: i.tierUnitId ? codeById.get(i.tierUnitId) ?? i.tierUnitId : null,
  })) as SaleItemRow[];

  return toSaleDetailDto({
    sale: row,
    items,
    paid: row.paidAmount,
    cashier: row.creator,
    role,
  });
}

// ---------------------------------------------------------------------------
// CREATE SALE (§3.6 / §5.4)
// ---------------------------------------------------------------------------

export interface CreateSaleResult {
  sale: ReturnType<typeof toSaleDetailDto>;
  stock: { productId: string; stockBase: number; reservedWarning: boolean }[];
  /** true bila tinggi/preview client berbeda dengan hitungan server */
  priceRecomputed: boolean;
}

export async function createSale(
  input: CreateSaleInput,
  session: SessionUser
): Promise<CreateSaleResult> {
  let result: {
    saleId: string;
    stock: CreateSaleResult["stock"];
    priceRecomputed: boolean;
    credit: Record<string, unknown> | null;
  };

  try {
    result = await withTx(async (tx: Tx) => {
      const fields: Record<string, string> = {};

      // Idempotensi: id UUID client + kode faktur unik.
      const existing = await tx.sale.findFirst({
        where: { OR: [{ id: input.id }, { code: input.code }] },
        select: { id: true },
      });
      if (existing) {
        throw new AppError("ALREADY_EXISTS", "Transaksi dengan id/kode ini sudah ada");
      }

      const occurredAt = new Date(input.occurredAt);
      if (Number.isNaN(occurredAt.getTime())) {
        throw new AppError("VALIDATION_ERROR", "occurredAt tidak valid", {
          fields: { occurredAt: "format ISO 8601" },
        });
      }

      const productIds = [...new Set(input.items.map((i) => i.productId))];
      const productRows = await tx.product.findMany({
        where: { id: { in: productIds } },
        select: saleProductSelect,
      });
      const products = new Map(productRows.map((p) => [p.id, p]));

      const customer = input.customerId
        ? ((await tx.customer.findUnique({
            where: { id: input.customerId },
            select: saleCustomerSelect,
          })) as SaleCustomer | null)
        : null;
      if (input.customerId && !customer) {
        throw new AppError("VALIDATION_ERROR", "Pelanggan tidak ditemukan", {
          fields: { customerId: "pelanggan tidak ditemukan" },
        });
      }
      if (customer && !customer.isActive) {
        throw new AppError("VALIDATION_ERROR", "Pelanggan tidak aktif", {
          fields: { customerId: "pelanggan tidak aktif" },
        });
      }

      const items = prepareItems(input.items, products, customer, fields);

      const subtotal = items.reduce((a, i) => a + i.gross, 0);
      const lineDiscount = items.reduce((a, i) => a + i.discount, 0);
      const globalDiscount = Math.min(
        Math.max(0, input.globalDiscount ?? 0),
        Math.max(0, subtotal - lineDiscount)
      );
      const total = Math.max(0, subtotal - lineDiscount - globalDiscount);

      const downPayment = Math.max(0, input.initialPayment?.amount ?? 0);
      let paidAmount = 0;
      let change = 0;
      let dueDate: Date | null = null;
      let creditInfo: Record<string, unknown> | null = null;

      if (input.paymentType === "TUNAI") {
        // Tanpa initialPayment → tunai penuh. DP tunai harus ≥ total.
        paidAmount = downPayment > 0 ? downPayment : total;
        if (paidAmount < total) {
          throw new AppError(
            "PAYMENT_INSUFFICIENT",
            `Pembayaran tunai kurang ${formatRupiah(total - paidAmount)}`,
            { fields: { "initialPayment.amount": `minimal ${formatRupiah(total)}` } }
          );
        }
        change = Math.max(0, paidAmount - total);
      } else {
        if (!customer) {
          throw new AppError("VALIDATION_ERROR", "Transaksi tempo wajib memilih pelanggan", {
            fields: { customerId: "wajib untuk TEMPO" },
          });
        }
        if (customer.limitPiutang <= 0 || customer.limitTempo <= 0) {
          throw new AppError(
            "CREDIT_LIMIT_EXCEEDED",
            `${customer.name} belum memiliki plafon/tempo piutang`
          );
        }

        const agg = await tx.sale.aggregate({
          where: { customerId: customer.id, status: "COMPLETED" },
          _sum: { total: true, paidAmount: true },
        });
        const outstanding = Math.max(
          0,
          (agg._sum.total ?? 0) - (agg._sum.paidAmount ?? 0)
        );
        const newDebt = Math.max(0, total - downPayment);
        if (outstanding + newDebt > customer.limitPiutang) {
          throw new AppError(
            "CREDIT_LIMIT_EXCEEDED",
            `Sisa limit ${customer.name} ${formatRupiah(
              customer.limitPiutang - outstanding
            )} < ${formatRupiah(newDebt)}`,
            { fields: { total: `maksimal ${formatRupiah(customer.limitPiutang - outstanding)}` } }
          );
        }
        paidAmount = downPayment;
        dueDate = dueDateFrom(occurredAt, customer.limitTempo);
        creditInfo = {
          customerId: customer.id,
          outstandingBefore: outstanding,
          newDebt,
          limitPiutang: customer.limitPiutang,
          dueDate: iso(dueDate),
        };
      }

      // Validasi selesai → baru tulis. Transaksi rollback bila salah satu gagal.
      const stockMap = new Map<string, CreateSaleResult["stock"][number]>();
      for (const item of items) {
        const mv = await applyMovement(tx, {
          productId: item.product.id,
          type: "SALE",
          qtyDelta: -item.qtyBase,
          unitId: item.unitId,
          refType: "Sale",
          refId: input.id,
          userId: session.userId,
          productName: item.product.name,
          baseUnitCode: item.product.baseUnit.code,
          // Penjualan tidak boleh menyisakan stok negatif; default applyMovement = false.
        });
        stockMap.set(item.product.id, {
          productId: item.product.id,
          stockBase: mv.balanceAfter,
          reservedWarning: mv.balanceAfter < item.product.minStock,
        });
      }

      await tx.sale.create({
        data: {
          id: input.id,
          code: input.code,
          customerId: customer?.id ?? null,
          customerName: customer?.name ?? null,
          createdBy: session.userId,
          paymentType: input.paymentType,
          status: "COMPLETED",
          source: input.source ?? "ONLINE",
          subtotal,
          lineDiscount,
          globalDiscount,
          total,
          paidAmount,
          change,
          occurredAt,
          dueDate,
          note: input.note ?? null,
          syncBatchId: input.syncBatchId ?? null,
        },
      });

      for (const item of items) {
        await tx.saleItem.create({
          data: {
            saleId: input.id,
            productId: item.product.id,
            productName: item.product.name,
            sku: item.product.sku,
            unitId: item.unitId,
            unitCode: item.unitCode,
            qtyBase: item.qtyBase,
            qtyUnit: item.input.qtyUnit,
            unitFactor: item.unitFactor,
            tierUnitId: item.tierUnitId,
            unitPrice: item.unitPrice,
            priceAmount: item.priceAmount,
            discount: item.discount,
            total: item.net,
            costPrice: item.product.costPrice,
          },
        });
      }

      // Pembayaran awal: tunai = lunas; tempo = DP (boleh 0 → tidak dibuat).
      if (input.paymentType === "TUNAI" || downPayment > 0) {
        await tx.payment.create({
          data: {
            id: input.initialPayment?.id ?? randomUUID(),
            saleId: input.id,
            customerId: customer?.id ?? null,
            amount: paidAmount,
            method: input.initialPayment?.method ?? "TUNAI",
            kind: "SALE",
            occurredAt,
            userId: session.userId,
            note: input.note ?? null,
          },
        });
      }

      return {
        saleId: input.id,
        stock: [...stockMap.values()],
        priceRecomputed: items.some(
          (i) => i.input.qtyBase !== undefined && i.input.qtyBase !== i.qtyBase
        ),
        credit: creditInfo,
      };
    });
  } catch (e) {
    if (isUniqueError(e)) {
      throw new AppError("ALREADY_EXISTS", "Transaksi dengan id/kode ini sudah ada");
    }
    throw e;
  }

  const sale = await fetchDetail(result.saleId, session.role);

  await audit({
    actor: session,
    action: "SALE_CREATED",
    entityType: "Sale",
    entityId: result.saleId,
    detail: {
      saleId: result.saleId,
      code: sale.code,
      total: sale.total,
      paymentType: sale.paymentType,
      source: sale.source,
      itemCount: sale.items.length,
      items: sale.items.map((i) => ({
        productId: i.productId,
        name: i.productName,
        qtyBase: i.qtyBase,
        total: i.total,
      })),
      credit: result.credit,
      priceRecomputed: result.priceRecomputed,
    },
  });

  return { sale, stock: result.stock, priceRecomputed: result.priceRecomputed };
}

// ---------------------------------------------------------------------------
// READ (§3.6 — KASIR hanya transaksi sendiri)
// ---------------------------------------------------------------------------

export async function listSales(
  params: ListSalesParams,
  session: SessionUser
): Promise<{
  items: SaleListItemDto[];
  total: number;
  page: number;
  pageSize: number;
}> {
  if (
    session.role === "KASIR" &&
    (params.scope === "all" || (params.cashierId && params.cashierId !== session.userId))
  ) {
    throw new AppError("SCOPE_DENIED", "Kasir hanya dapat melihat transaksi sendiri");
  }

  const where: Prisma.SaleWhereInput = {};
  if (session.role === "KASIR") where.createdBy = session.userId;
  else if (params.cashierId) where.createdBy = params.cashierId;
  if (params.customerId) where.customerId = params.customerId;
  if (params.paymentType) where.paymentType = params.paymentType;
  if (params.status) where.status = params.status;
  if (params.from || params.to) {
    where.occurredAt = {
      ...(params.from ? { gte: startOfDay(params.from) } : {}),
      ...(params.to ? { lte: endOfDay(params.to) } : {}),
    };
  }
  if (params.q) {
    const q = params.q.trim();
    where.OR = [{ code: { contains: q } }, { customerName: { contains: q } }];
  }

  const [total, rows] = await Promise.all([
    db.sale.count({ where }),
    db.sale.findMany({
      where,
      select: saleListSelect,
      orderBy: { occurredAt: "desc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
    }),
  ]);

  const items: SaleListItemDto[] = rows.map((r) => {
    const remaining = Math.max(0, r.total - r.paidAmount);
    return {
      id: r.id,
      code: r.code,
      occurredAt: iso(r.occurredAt)!,
      customerName: r.customerName,
      customerId: r.customerId,
      cashier: r.creator,
      paymentType: r.paymentType,
      status: r.status,
      source: r.source,
      total: r.total,
      paidAmount: r.paidAmount,
      remaining,
      isOverdue: isOverdue({ remaining, dueDate: r.dueDate }).isOverdue,
      itemCount: r._count.items,
      printCount: r.printCount,
    };
  });

  return { items, total, page: params.page, pageSize: params.pageSize };
}

export async function getSale(id: string, session: SessionUser) {
  const found = await db.sale.findUnique({
    where: { id },
    select: { createdBy: true },
  });
  if (!found) throw AppError.notFound("Transaksi tidak ditemukan");
  assertScope(session, found.createdBy, "transaksi");
  return fetchDetail(id, session.role);
}

// ---------------------------------------------------------------------------
// VOID (ADMIN+) — kembalikan stok, tandai VOIDED, audit
// ---------------------------------------------------------------------------

export async function voidSale(args: {
  saleId: string;
  reason: string;
  session: SessionUser;
}) {
  const { saleId, reason, session } = args;
  const voidedAt = new Date();

  const result = await withTx(async (tx: Tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: {
        id: true,
        total: true,
        status: true,
        createdBy: true,
        items: {
          select: {
            id: true,
            productId: true,
            productName: true,
            qtyBase: true,
            unitId: true,
            unit: { select: { code: true } },
          },
        },
      },
    });
    if (!sale) throw AppError.notFound("Transaksi tidak ditemukan");
    assertScope(session, sale.createdBy, "transaksi");
    if (sale.status === "VOIDED") {
      throw new AppError("ALREADY_VOIDED", "Transaksi sudah pernah di-void");
    }

    const reversals: {
      id: string;
      productId: string;
      qtyDelta: number;
      balanceAfter: number;
    }[] = [];
    for (const item of sale.items) {
      const mv = await applyMovement(tx, {
        productId: item.productId,
        type: "VOID_SALE",
        qtyDelta: item.qtyBase,
        unitId: item.unitId,
        refType: "Sale",
        refId: saleId,
        note: reason,
        userId: session.userId,
        productName: item.productName,
        baseUnitCode: item.unit.code,
      });
      reversals.push({
        id: mv.movementId,
        productId: item.productId,
        qtyDelta: item.qtyBase,
        balanceAfter: mv.balanceAfter,
      });
    }

    await tx.sale.update({
      where: { id: saleId },
      data: {
        status: "VOIDED",
        voidedAt,
        voidedBy: session.userId,
        voidReason: reason,
        voidReversalId: reversals[0]?.id ?? null,
        isOverdueCached: false,
      },
    });

    return { saleId, total: sale.total, createdBy: sale.createdBy, reversals };
  });

  await audit({
    actor: session,
    action: "SALE_VOIDED",
    entityType: "Sale",
    entityId: saleId,
    detail: {
      reason,
      total: result.total,
      items: result.reversals.map((r) => ({
        productId: r.productId,
        qtyDelta: r.qtyDelta,
        balanceAfter: r.balanceAfter,
      })),
    },
  });

  const first = result.reversals[0];
  return {
    sale: { id: saleId, status: "VOIDED", voidedAt: iso(voidedAt) },
    stockReversal: {
      movementId: first?.id ?? "",
      qtyDelta: first?.qtyDelta ?? 0,
    },
    reversals: result.reversals,
  };
}

// ---------------------------------------------------------------------------
// PENERIMAAN PIUTANG (ADMIN+)
// ---------------------------------------------------------------------------

export async function addPayment(args: {
  saleId: string;
  input: PaymentInput;
  session: SessionUser;
}) {
  const { saleId, input, session } = args;
  const paymentId = input.id?.trim() || randomUUID();
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
  if (Number.isNaN(occurredAt.getTime())) {
    throw new AppError("VALIDATION_ERROR", "occurredAt tidak valid", {
      fields: { occurredAt: "format ISO 8601" },
    });
  }

  const result = await withTx(async (tx: Tx) => {
    const duplicate = await tx.payment.findUnique({ where: { id: paymentId } });
    if (duplicate) {
      throw new AppError("ALREADY_EXISTS", "Pembayaran dengan id ini sudah tercatat");
    }

    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: {
        id: true,
        customerId: true,
        customerName: true,
        paymentType: true,
        status: true,
        total: true,
        paidAmount: true,
        dueDate: true,
        createdBy: true,
      },
    });
    if (!sale) throw AppError.notFound("Transaksi tidak ditemukan");
    assertScope(session, sale.createdBy, "transaksi");
    if (sale.status !== "COMPLETED") {
      throw new AppError("ALREADY_VOIDED", "Transaksi sudah di-void");
    }

    const remainingBefore = Math.max(0, sale.total - sale.paidAmount);
    const check = validateReceipt({
      total: sale.total,
      paid: sale.paidAmount,
      amount: input.amount,
      paymentType: sale.paymentType as PaymentType,
    });
    if (check === "NOT_TEMPO") {
      throw new AppError("SALE_NOT_TEMPO", "Transaksi ini bukan piutang tempo");
    }
    if (check === "ZERO") {
      throw new AppError("PAYMENT_EXCEEDS_REMAINING", "Piutang ini sudah lunas");
    }
    if (check === "EXCEEDS") {
      throw new AppError(
        "PAYMENT_EXCEEDS_REMAINING",
        `Pembayaran melebihi sisa tagihan ${formatRupiah(remainingBefore)}`,
        { fields: { amount: `maksimal ${formatRupiah(remainingBefore)}` } }
      );
    }

    const paid = sale.paidAmount + input.amount;
    const overdue = isOverdue({
      remaining: Math.max(0, sale.total - paid),
      dueDate: sale.dueDate,
    });

    const payment = await tx.payment.create({
      data: {
        id: paymentId,
        saleId,
        customerId: sale.customerId,
        amount: input.amount,
        method: input.method,
        kind: "RECEIPT",
        occurredAt,
        userId: session.userId,
        note: input.note ?? null,
      },
    });
    await tx.sale.update({
      where: { id: saleId },
      data: { paidAmount: paid, isOverdueCached: overdue.isOverdue },
    });

    const receivable = calcReceivable({
      total: sale.total,
      paid,
      dueDate: sale.dueDate,
    });

    return {
      payment: {
        id: payment.id,
        saleId,
        customerId: sale.customerId,
        amount: payment.amount,
        method: payment.method,
        kind: payment.kind,
        occurredAt: iso(payment.occurredAt),
        receivedAt: iso(payment.receivedAt),
        userId: payment.userId,
        note: payment.note,
      },
      receivable: {
        saleId,
        customer: sale.customerName,
        ...receivable,
        dueDate: iso(sale.dueDate),
      },
    };
  });

  await audit({
    actor: session,
    action: "RECEIPT_RECEIVED",
    entityType: "Receivable",
    entityId: saleId,
    detail: {
      saleId,
      paymentId: result.payment.id,
      amount: result.payment.amount,
      method: result.payment.method,
    },
  });

  return result;
}

// ---------------------------------------------------------------------------
// CETAK ULANG (watermark)
// ---------------------------------------------------------------------------

export async function incrementPrintCount(
  saleId: string,
  session: SessionUser
): Promise<{ saleId: string; printCount: number }> {
  const { before, after } = await withTx(async (tx: Tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: { createdBy: true, printCount: true },
    });
    if (!sale) throw AppError.notFound("Transaksi tidak ditemukan");
    assertScope(session, sale.createdBy, "transaksi");
    const updated = await tx.sale.update({
      where: { id: saleId },
      data: { printCount: { increment: 1 } },
      select: { printCount: true },
    });
    return { before: sale.printCount, after: updated.printCount };
  });

  // Audit di luar transaksi update agar kegagalan log tidak membatalkan cetak.
  await audit({
    actor: session,
    action: "PRINT_COUNT_INCREMENTED",
    entityType: "Sale",
    entityId: saleId,
    detail: { before, after },
  });

  return { saleId, printCount: after };
}
