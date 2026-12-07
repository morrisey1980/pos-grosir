// tests/helpers/db.ts — akses DB test & reset data yang bisa berubah.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { db } from "@/lib/services/db";
import type { SessionUser } from "@/lib/auth/session";
import type { Role } from "@/lib/permissions";

let baseline: Record<string, number> | null = null;

function baselineStock(): Record<string, number> {
  if (!baseline) {
    baseline = JSON.parse(
      readFileSync(resolve(__dirname, "..", ".test-baseline.json"), "utf8")
    ) as Record<string, number>;
  }
  return baseline;
}

/**
 * Hapus semua baris yang dibuat test & pulihkan saldo stok seed.
 * Master data (user/unit/produk/tier/pelanggan/settings/purchase seed) sengaja
 * dipertahankan agar tiap test borrow fixture yang identik.
 */
export async function resetMutableState(): Promise<void> {
  await db.payment.deleteMany();
  await db.saleItem.deleteMany();
  await db.sale.deleteMany();
  await db.stockMovement.deleteMany();
  await db.auditLog.deleteMany();
  await db.session.deleteMany();

  const stock = baselineStock();
  for (const [id, stockBase] of Object.entries(stock)) {
    await db.product.updateMany({ where: { id }, data: { stockBase } });
  }
}

export async function findUser(username: string) {
  const user = await db.user.findUniqueOrThrow({ where: { username } });
  return user;
}

/** SessionUser sintetis — dipakai test service/serializer tanpa cookie. */
export function fakeSession(role: Role, userId = `user-${role.toLowerCase()}`): SessionUser {
  return {
    sessionId: `session-${role.toLowerCase()}`,
    userId,
    username: role.toLowerCase(),
    name: role,
    role,
    mustChangePassword: false,
    shiftStartedAt: new Date("2026-11-29T00:00:00.000Z"),
  };
}

export async function realSession(role: Role): Promise<SessionUser> {
  const username = { OWNER: "owner", ADMIN: "admin", KASIR: "kasir1", MASTER: "master" }[role];
  const user = await findUser(username);
  return fakeSession(role, user.id);
}

export async function productBySku(sku: string) {
  return db.product.findUniqueOrThrow({
    where: { sku },
    include: { units: { include: { unit: true } }, baseUnit: true, priceTiers: true },
  });
}

export async function customerByCode(code: string) {
  return db.customer.findUniqueOrThrow({ where: { code } });
}

export async function stockOf(productId: string): Promise<number> {
  return (await db.product.findUniqueOrThrow({ where: { id: productId } })).stockBase;
}
