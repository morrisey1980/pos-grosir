// lib/services/db.ts — PrismaClient singleton + helper transaksi (M6)

import { PrismaClient, Prisma } from "@prisma/client";

/* eslint-disable no-var */
declare global {
  var __prisma: PrismaClient | undefined;
}

export const db: PrismaClient =
  globalThis.__prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalThis.__prisma = db;

export type Tx = Prisma.TransactionClient;

/**
 * Jalankan fn dalam satu transaksi DB.
 * Semua perubahan stok + transaksi jual WAJIB lewat sini agar atomic (§5 transaksi stok).
 */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.$transaction(fn, { timeout: 15_000, maxWait: 5_000 });
}
