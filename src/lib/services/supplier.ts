// lib/services/supplier.ts — master supplier (ADMIN+ untuk tulis, ALL untuk baca).

import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import { db } from "./db";

const supplierSelect = {
  id: true,
  name: true,
  phone: true,
  address: true,
  note: true,
  isActive: true,
  createdAt: true,
} satisfies Prisma.SupplierSelect;

type SupplierRow = Prisma.SupplierGetPayload<{ select: typeof supplierSelect }>;

export interface SupplierDto {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  note: string | null;
  isActive: boolean;
  createdAt: string;
}

const toDto = (s: SupplierRow): SupplierDto => ({
  id: s.id,
  name: s.name,
  phone: s.phone,
  address: s.address,
  note: s.note,
  isActive: s.isActive,
  createdAt: s.createdAt.toISOString(),
});

export async function listSuppliers(params: { q?: string; page: number; pageSize: number }) {
  const where: Prisma.SupplierWhereInput = {};
  if (params.q) {
    const q = params.q.trim();
    where.OR = [{ name: { contains: q } }, { phone: { contains: q } }];
  }
  const [total, rows] = await Promise.all([
    db.supplier.count({ where }),
    db.supplier.findMany({
      where,
      select: supplierSelect,
      orderBy: { name: "asc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
    }),
  ]);
  return {
    items: rows.map(toDto),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}

export async function getSupplier(id: string) {
  const row = await db.supplier.findUnique({ where: { id }, select: supplierSelect });
  if (!row) throw AppError.notFound("Supplier tidak ditemukan");
  return toDto(row);
}

export async function createSupplier(input: {
  name: string;
  phone?: string | null;
  address?: string | null;
  note?: string | null;
  isActive?: boolean;
}) {
  const row = await db.supplier.create({
    data: {
      name: input.name,
      phone: input.phone ?? null,
      address: input.address ?? null,
      note: input.note ?? null,
      isActive: input.isActive ?? true,
    },
    select: supplierSelect,
  });
  return toDto(row);
}

export async function updateSupplier(
  id: string,
  input: Partial<{ name: string; phone: string | null; address: string | null; note: string | null; isActive: boolean }>
) {
  const found = await db.supplier.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw AppError.notFound("Supplier tidak ditemukan");
  const row = await db.supplier.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
    select: supplierSelect,
  });
  return toDto(row);
}

/** Soft-delete: supplier tetap di DB agar riwayat pembelian tidak putus. */
export async function deleteSupplier(id: string): Promise<{ id: string; isActive: false }> {
  const found = await db.supplier.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw AppError.notFound("Supplier tidak ditemukan");
  await db.supplier.update({ where: { id }, data: { isActive: false } });
  return { id, isActive: false };
}
