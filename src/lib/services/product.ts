// lib/services/product.ts (M4) — CRUD produk, tier harga, barcode, harga khusus.

import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has } from "@/lib/permissions";
import { db, withTx } from "./db";
import { audit } from "./audit";
import {
  productBaseSelect,
  productOwnerSelect,
  type ProductBase,
  type ProductOwner,
} from "@/lib/serialize/select";
import { toProductDto, type ProductDto } from "@/lib/serialize/product";

type ProductRow = ProductBase & Partial<Pick<ProductOwner, "costPrice" | "lastCostPrice" | "supplierId" | "supplier">>;

export interface ListProductsParams {
  q?: string;
  page: number;
  pageSize: number;
  includeInactive?: boolean;
}

export async function listProducts(
  params: ListProductsParams,
  session: SessionUser
): Promise<{ items: ProductDto[]; total: number; page: number; pageSize: number }> {
  const where: Prisma.ProductWhereInput = {};
  if (!params.includeInactive || session.role === "KASIR") where.isActive = true;
  if (params.q) {
    const q = params.q.trim();
    where.OR = [
      { sku: { contains: q } },
      { name: { contains: q } },
      { barcode: { contains: q } },
    ];
  }

  const [total, rows] = await Promise.all([
    db.product.count({ where }),
    has(session.role, "cost.view")
      ? db.product.findMany({
          where,
          select: productOwnerSelect,
          orderBy: { name: "asc" },
          skip: (params.page - 1) * params.pageSize,
          take: params.pageSize,
        })
      : db.product.findMany({
          where,
          select: productBaseSelect,
          orderBy: { name: "asc" },
          skip: (params.page - 1) * params.pageSize,
          take: params.pageSize,
        }),
  ]);

  return {
    items: (rows as ProductRow[]).map((r) => toProductDto(r, session.role)),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}

async function fetchRow(id: string, role: SessionUser["role"]): Promise<ProductRow | null> {
  const row =
    has(role, "cost.view")
      ? await db.product.findUnique({ where: { id }, select: productOwnerSelect })
      : await db.product.findUnique({ where: { id }, select: productBaseSelect });
  return (row as ProductRow | null) ?? null;
}

export async function getProduct(id: string, session: SessionUser): Promise<ProductDto> {
  const row = await fetchRow(id, session.role);
  if (!row) throw AppError.notFound("Produk tidak ditemukan");
  return toProductDto(row, session.role);
}

export async function getByBarcode(
  code: string,
  session: SessionUser
): Promise<ProductDto> {
  // Scanner HID / input manual: trim spasi. Dua tahap dengan prioritas jelas —
  // barcode dulu (unik, pemilik kode menang), baru fallback SKU. SQLite tidak
  // punya `mode: "insensitive"`, jadi SKU dibandingkan persis + versi uppercase.
  const term = code.trim();
  const select = has(session.role, "cost.view") ? productOwnerSelect : productBaseSelect;

  let row = await db.product.findFirst({
    where: { isActive: true, barcode: term },
    select,
  });

  if (!row) {
    row = await db.product.findFirst({
      where: { isActive: true, sku: { in: [term, term.toUpperCase()] } },
      select,
    });
  }

  if (!row) throw AppError.notFound("Produk tidak ditemukan");
  return toProductDto(row as ProductRow, session.role);
}

// ---------------------------------------------------------------------------
// Create / Update
// ---------------------------------------------------------------------------

/** Soft-delete: produk tetap di DB (FK riwayat tidak boleh putus), hanya nonaktif. */
export async function deleteProduct(id: string): Promise<{ id: string; isActive: false }> {
  const found = await db.product.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw AppError.notFound("Produk tidak ditemukan");
  await db.product.update({ where: { id }, data: { isActive: false } });
  return { id, isActive: false };
}

/** Ringkasan stok satu produk — costPrice/stockValue hanya untuk OWNER. */
export async function getProductStock(id: string, session: SessionUser) {
  const row = await db.product.findUnique({
    where: { id },
    select: {
      id: true,
      sku: true,
      name: true,
      stockBase: true,
      minStock: true,
      baseUnit: { select: { code: true } },
      ...(has(session.role, "cost.view") ? { costPrice: true } : {}),
    },
  });
  if (!row) throw AppError.notFound("Produk tidak ditemukan");
  const base = {
    productId: row.id,
    sku: row.sku,
    name: row.name,
    stockBase: row.stockBase,
    minStock: row.minStock,
    unit: row.baseUnit.code,
    belowMin: row.stockBase < row.minStock,
  };
  if (has(session.role, "cost.view") && "costPrice" in row) {
    return { ...base, costPrice: row.costPrice, stockValue: row.stockBase * row.costPrice };
  }
  return base;
}

export interface ProductUnitInput {
  unitCode: string;
  factor: number;
  isDefault?: boolean;
}

export interface ProductTierInput {
  unitCode: string;
  minQty: number;
  priceAmount: number;
}

export interface CreateProductInput {
  sku: string;
  name: string;
  barcode?: string | null;
  description?: string | null;
  baseUnitCode: string;
  units?: ProductUnitInput[];
  minStock?: number;
  moqBase?: number;
  costPrice?: number;
  supplierId?: string | null;
  priceTiers?: ProductTierInput[];
  isActive?: boolean;
}

export async function createProduct(
  input: CreateProductInput,
  session: SessionUser
): Promise<ProductDto> {
  const baseUnitRow = await db.unit.findUnique({
    where: { code: input.baseUnitCode.toUpperCase() },
  });
  if (!baseUnitRow || !baseUnitRow.isActive) {
    throw new AppError("VALIDATION_ERROR", `Satuan ${input.baseUnitCode} tidak ditemukan`, {
      fields: { baseUnitCode: "satuan tidak dikenal" },
    });
  }

  const unitEntries = (input.units ?? []).map((u) => ({
    code: u.unitCode.toUpperCase(),
    factor: u.factor,
    isDefault: u.isDefault ?? false,
  }));
  for (const u of unitEntries) {
    if (!Number.isInteger(u.factor) || u.factor < 1) {
      throw new AppError("VALIDATION_ERROR", "Faktor satuan wajib ≥ 1", {
        fields: { units: "factor harus bilangan bulat ≥ 1" },
      });
    }
    if (u.code === baseUnitRow.code) {
      throw new AppError("VALIDATION_ERROR", `Satuan dasar ${u.code} tidak perlu diulang`, {
        fields: { units: "satuan dasar sudah otomatis" },
      });
    }
  }

  // Resolusi semua unitId SEBELUM menulis (tidak ada FK palsu)
  const unitIdByCode = new Map<string, { id: string; factor: number }>();
  unitIdByCode.set(baseUnitRow.code, { id: baseUnitRow.id, factor: 1 });
  for (const u of unitEntries) {
    if (unitIdByCode.has(u.code)) {
      throw new AppError("VALIDATION_ERROR", `Satuan ${u.code} duplikat`, {
        fields: { units: `duplikat ${u.code}` },
      });
    }
    const row = await db.unit.findUnique({ where: { code: u.code } });
    if (!row || !row.isActive) {
      throw new AppError("VALIDATION_ERROR", `Satuan ${u.code} tidak ditemukan`, {
        fields: { units: `satuan ${u.code} tidak dikenal` },
      });
    }
    unitIdByCode.set(u.code, { id: row.id, factor: u.factor });
  }

  const created = await withTx(async (tx) => {
    const skuTaken = await tx.product.findUnique({ where: { sku: input.sku } });
    if (skuTaken) throw new AppError("SKU_TAKEN", `SKU ${input.sku} sudah dipakai`);
    if (input.barcode) {
      const bcTaken = await tx.product.findUnique({ where: { barcode: input.barcode } });
      if (bcTaken) throw new AppError("BARCODE_TAKEN", `Barcode ${input.barcode} sudah dipakai`);
    }
    if (input.supplierId) {
      const sup = await tx.supplier.findUnique({ where: { id: input.supplierId } });
      if (!sup) throw AppError.notFound("Supplier tidak ditemukan");
    }

    const product = await tx.product.create({
      data: {
        sku: input.sku,
        name: input.name,
        barcode: input.barcode ?? null,
        description: input.description ?? null,
        baseUnitId: baseUnitRow.id,
        minStock: input.minStock ?? 0,
        moqBase: input.moqBase ?? 1,
        costPrice: input.costPrice ?? 0,
        supplierId: input.supplierId ?? null,
        isActive: input.isActive ?? true,
      },
    });

    for (const [code, entry] of unitIdByCode) {
      await tx.productUnit.create({
        data: {
          productId: product.id,
          unitId: entry.id,
          factor: entry.factor,
          isDefault: unitEntries.find((u) => u.code === code)?.isDefault ?? false,
        },
      });
    }

    if (input.priceTiers && input.priceTiers.length > 0) {
      for (const t of input.priceTiers) {
        const code = t.unitCode.toUpperCase();
        const entry = unitIdByCode.get(code);
        if (!entry) {
          throw new AppError(
            "VALIDATION_ERROR",
            `Satuan ${t.unitCode} bukan satuan produk ini`,
            { fields: { priceTiers: `satuan ${t.unitCode} tidak valid` } }
          );
        }
        if (t.minQty < 1 || t.priceAmount < 0) {
          throw new AppError("VALIDATION_ERROR", "Tier harga tidak valid", {
            fields: { priceTiers: "minQty ≥ 1 dan priceAmount ≥ 0" },
          });
        }
        await tx.productPriceTier.create({
          data: {
            productId: product.id,
            unitId: entry.id,
            minQty: t.minQty,
            minQtyBase: t.minQty * entry.factor,
            priceAmount: t.priceAmount,
          },
        });
      }
    }

    return product;
  });

  return getProduct(created.id, session);
}

export interface UpdateProductInput {
  name?: string;
  barcode?: string | null;
  description?: string | null;
  minStock?: number;
  moqBase?: number;
  supplierId?: string | null;
  isActive?: boolean;
  costPrice?: number; // ⚠️ hanya OWNER
}

export async function updateProduct(
  id: string,
  input: UpdateProductInput,
  session: SessionUser
): Promise<ProductDto> {
  const existing = await db.product.findUnique({ where: { id } });
  if (!existing) throw AppError.notFound("Produk tidak ditemukan");

  // costPrice = rahasia owner → Admin/Kasir tidak boleh mengubah/membaca
  if (input.costPrice !== undefined && !has(session.role, "cost.view")) {
    await audit({
      actor: session,
      action: "COST_ACCESS_DENIED",
      entityType: "Product",
      entityId: id,
      detail: { path: "PATCH /api/products/:id", required: "cost.view", role: session.role },
    });
    throw new AppError("PERMISSION_DENIED", "Hanya Owner yang boleh mengubah data modal");
  }

  if (input.barcode) {
    const dup = await db.product.findFirst({
      where: { barcode: input.barcode, NOT: { id } },
    });
    if (dup) throw new AppError("BARCODE_TAKEN", `Barcode ${input.barcode} sudah dipakai`);
  }
  if (input.supplierId) {
    const sup = await db.supplier.findUnique({ where: { id: input.supplierId } });
    if (!sup) throw AppError.notFound("Supplier tidak ditemukan");
  }

  await db.product.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.barcode !== undefined ? { barcode: input.barcode } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.minStock !== undefined ? { minStock: input.minStock } : {}),
      ...(input.moqBase !== undefined ? { moqBase: input.moqBase } : {}),
      ...(input.supplierId !== undefined ? { supplierId: input.supplierId } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.costPrice !== undefined ? { costPrice: input.costPrice } : {}),
    },
  });

  return getProduct(id, session);
}

// ---------------------------------------------------------------------------
// Tier harga (GET/PUT prices) — §3.3
// ---------------------------------------------------------------------------

export async function getPrices(id: string, session: SessionUser) {
  const product = await db.product.findUnique({
    where: { id },
    select: { id: true, priceTiers: { where: { isActive: true }, orderBy: { minQtyBase: "asc" } } },
  });
  if (!product) throw AppError.notFound("Produk tidak ditemukan");
  const unitIds = product.priceTiers.map((t) => t.unitId);
  const units = await db.unit.findMany({ where: { id: { in: unitIds } } });
  const codeById = new Map(units.map((u) => [u.id, u.code]));
  void session;
  return {
    priceTiers: product.priceTiers.map((t) => ({
      id: t.id,
      unitId: t.unitId,
      unitCode: codeById.get(t.unitId) ?? "",
      minQty: t.minQty,
      minQtyBase: t.minQtyBase,
      priceAmount: t.priceAmount,
      priority: t.priority,
      isActive: t.isActive,
    })),
  };
}

export async function replacePrices(args: {
  productId: string;
  priceTiers: ProductTierInput[];
  reason?: string;
  session: SessionUser;
}): Promise<{ priceTiers: unknown[] }> {
  const { productId, priceTiers, reason, session } = args;
  if (priceTiers.length === 0) {
    throw new AppError("VALIDATION_ERROR", "priceTiers wajib diisi", {
      fields: { priceTiers: "minimal satu tier" },
    });
  }

  const before = await getPrices(productId, session);

  const after = await withTx(async (tx) => {
    const product = await tx.product.findUniqueOrThrow({
      where: { id: productId },
      select: {
        id: true,
        baseUnitId: true,
        baseUnit: { select: { code: true } },
        units: { select: { unitId: true, factor: true, unit: { select: { code: true } } } },
      },
    });
    const factorByCode = new Map<string, { unitId: string; factor: number }>();
    factorByCode.set(product.baseUnit.code, { unitId: product.baseUnitId, factor: 1 });
    for (const u of product.units) {
      factorByCode.set(u.unit.code, { unitId: u.unitId, factor: u.factor });
    }

    await tx.productPriceTier.deleteMany({ where: { productId } });
    for (const t of priceTiers) {
      const entry = factorByCode.get(t.unitCode.toUpperCase());
      if (!entry) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Satuan ${t.unitCode} bukan satuan produk ini`,
          { fields: { priceTiers: `satuan ${t.unitCode} tidak valid` } }
        );
      }
      if (t.minQty < 1 || t.priceAmount < 0) {
        throw new AppError("VALIDATION_ERROR", "Tier harga tidak valid", {
          fields: { priceTiers: "minQty ≥ 1, priceAmount ≥ 0" },
        });
      }
      await tx.productPriceTier.create({
        data: {
          productId,
          unitId: entry.unitId,
          minQty: t.minQty,
          minQtyBase: t.minQty * entry.factor,
          priceAmount: t.priceAmount,
        },
      });
    }
    return true;
  });
  void after;

  const next = await getPrices(productId, session);

  await audit({
    actor: session,
    action: "PRICE_TIER_CHANGED",
    entityType: "Product",
    entityId: productId,
    detail: {
      productId,
      before: before.priceTiers.map((t) => ({ unit: t.unitCode, minQty: t.minQty, price: t.priceAmount })),
      after: next.priceTiers.map((t) => ({ unit: t.unitCode, minQty: t.minQty, price: t.priceAmount })),
      reason: reason ?? null,
    },
  });

  return { priceTiers: next.priceTiers };
}
