// lib/services/unit.ts — daftar satuan aktif + buat satuan baru.

import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { db } from "./db";

export async function listUnits() {
  const units = await db.unit.findMany({
    where: { isActive: true },
    orderBy: { factor: "asc" },
    select: { id: true, code: true, name: true, factor: true, isActive: true },
  });
  return { items: units };
}

export async function createUnit(input: {
  code: string;
  name: string;
  factor: number;
  session: SessionUser;
}) {
  void input.session;
  const code = input.code.toUpperCase().trim();
  if (!Number.isInteger(input.factor) || input.factor < 1) {
    throw new AppError("VALIDATION_ERROR", "Faktor harus bilangan bulat ≥ 1", {
      fields: { factor: "harus ≥ 1" },
    });
  }
  const exists = await db.unit.findUnique({ where: { code } });
  if (exists) throw new AppError("ALREADY_EXISTS", `Satuan ${code} sudah ada`);
  const unit = await db.unit.create({
    data: { code, name: input.name.trim(), factor: input.factor },
    select: { id: true, code: true, name: true, factor: true },
  });
  return { unit };
}
