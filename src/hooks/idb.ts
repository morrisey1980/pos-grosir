// src/hooks/idb.ts — IndexedDB client-only (§5.2).
// Cache POS TIDAK PERNAH menyimpan data modal: costPrice/lastCostPrice/unitCost/
// profit/margin selalu dibuang, untuk semua role.
// Store: outbox, products, customers, sales, meta.

import type { CustomerDto, LocalSale, OutboxEntry, ProductDto, SaleInput } from "@/types/api";
import { createId } from "@/lib/uuid";

export const DB_NAME = "pos-grosir";
export const DB_VERSION = 2;
export const SYNC_EVENT = "pos:sync-changed";

export function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB tidak tersedia"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      // v2: cache produk lama mungkin berisi cost → buang seluruh store products
      // (hanya cache; store transaksi/outbox tidak disentuh).
      if (event.oldVersion > 0 && event.oldVersion < 2 && db.objectStoreNames.contains("products")) {
        db.deleteObjectStore("products");
      }
      if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "localId" });
      if (!db.objectStoreNames.contains("products")) db.createObjectStore("products", { keyPath: "id" });
      if (!db.objectStoreNames.contains("customers")) db.createObjectStore("customers", { keyPath: "id" });
      if (!db.objectStoreNames.contains("sales")) db.createObjectStore("sales", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Gagal membuka IndexedDB"));
  });
}

export type StoreName = "outbox" | "products" | "customers" | "sales" | "meta";

async function transaction<T>(
  store: StoreName,
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDB();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = run(tx.objectStore(store));
      let result: T;
      req.onsuccess = () => { result = req.result; };
      req.onerror = () => reject(req.error ?? new Error("Gagal mengakses IndexedDB"));
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? new Error("Transaksi IndexedDB gagal"));
      tx.onabort = () => reject(tx.error ?? new Error("Transaksi IndexedDB dibatalkan"));
    });
  } finally {
    db.close();
  }
}

export const idbGetAll = <T>(store: StoreName): Promise<T[]> => transaction(store, "readonly", (s) => s.getAll() as IDBRequest<T[]>);
export const idbGet = <T>(store: StoreName, key: string): Promise<T | undefined> =>
  transaction(store, "readonly", (s) => s.get(key) as IDBRequest<T | undefined>);
export const idbPut = (store: StoreName, value: unknown): Promise<IDBValidKey> =>
  transaction(store, "readwrite", (s) => s.put(value));
export const idbDelete = (store: StoreName, key: string): Promise<undefined> =>
  transaction(store, "readwrite", (s) => s.delete(key) as IDBRequest<undefined>);
export const idbClear = (store: StoreName): Promise<undefined> =>
  transaction(store, "readwrite", (s) => s.clear() as IDBRequest<undefined>);

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await idbGet<{ key: string; value: T }>("meta", key);
  return row?.value;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  await idbPut("meta", { key, value });
}

export function notifySyncChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SYNC_EVENT));
}

/**
 * Hapus field rahasia SEBELUM ditulis ke IndexedDB (ADR-11).
 * Cache POS selalu mode POS — tidak pernah menyimpan modal, apa pun role-nya.
 */
export function sanitizeProduct(product: ProductDto): ProductDto {
  // Konstruksi eksplisit field aman — costPrice/lastCostPrice/unitCost/profit/
  // margin/supplier tidak pernah ikut tersalin.
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    barcode: product.barcode,
    description: product.description ?? null,
    baseUnit: product.baseUnit,
    units: product.units,
    priceTiers: product.priceTiers,
    stockBase: product.stockBase,
    minStock: product.minStock,
    moqBase: product.moqBase,
    isActive: product.isActive,
    lowStock: product.lowStock,
  };
}

/** Cache pelanggan memakai bentuk minimal (cukup untuk transaksi kasir). */
export function sanitizeCustomer(customer: CustomerDto): CustomerDto {
  // Kasir hanya butuh data transaksi; jangan simpan riwayat/alamat lengkap.
  return {
    id: customer.id,
    code: customer.code,
    name: customer.name,
    phone: customer.phone ?? null,
    limitPiutang: customer.limitPiutang ?? 0,
    limitTempo: customer.limitTempo ?? 0,
    outstanding: customer.outstanding,
    creditAvailable: customer.creditAvailable,
    appliedPrices: customer.appliedPrices ?? [],
    isActive: customer.isActive,
  };
}

/** deviceId stabil per browser — dipakai penomoran faktur offline (§5.3). */
export function getDeviceId(): string {
  if (typeof window === "undefined") return "web0";
  const KEY = "posDeviceId";
  let id = window.localStorage.getItem(KEY);
  if (!id) {
    id = createId();
    window.localStorage.setItem(KEY, id);
  }
  return id;
}

function yyyymmdd(date: Date): string {
  const d = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** Nomor faktur client-generated: TRX-yyyymmdd-XXXX (4 hex dari device + seq harian). */
export async function nextSaleCode(occurredAt: Date): Promise<string> {
  const day = yyyymmdd(occurredAt);
  const key = `seq:${day}`;
  const prev = (await getMeta<number>(key)) ?? 0;
  const seq = prev + 1;
  await setMeta(key, seq);
  const devicePart = getDeviceId().replaceAll("-", "").slice(0, 4).toUpperCase();
  return `TRX-${day}-${devicePart}${seq.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Simpan niat transaksi ke outbox + snapshot lokal untuk struk offline. */
export async function enqueueSale(input: SaleInput, snapshot: LocalSale): Promise<OutboxEntry> {
  const entry: OutboxEntry = {
    localId: input.id,
    kind: "sale",
    payload: input,
    createdAt: new Date().toISOString(),
    attempts: 0,
    state: "pending",
    code: input.code,
    total: input.total,
  };
  await idbPut("outbox", entry);
  await idbPut("sales", snapshot);
  notifySyncChanged();
  return entry;
}

export async function enqueuePayment(
  id: string,
  payload: OutboxEntry["payload"],
  code = "",
  total = 0
): Promise<void> {
  await idbPut("outbox", {
    localId: id,
    kind: "payment",
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
    state: "pending",
    code,
    total,
  } satisfies OutboxEntry);
  notifySyncChanged();
}

/** Cache master data dari /api/sync/master — dipanggil saat login & setelah flush sukses. */
export async function cacheMaster(input: {
  products?: ProductDto[];
  customers?: CustomerDto[];
  units?: unknown[];
  deleted?: string[];
  serverTime?: string;
}): Promise<void> {
  for (const p of input.products ?? []) await idbPut("products", sanitizeProduct(p));
  for (const c of input.customers ?? []) await idbPut("customers", sanitizeCustomer(c));
  for (const id of input.deleted ?? []) {
    await idbDelete("products", id);
    await idbDelete("customers", id);
  }
  if (input.serverTime) await setMeta("lastSyncAt", input.serverTime);
}

/** Simpan hasil pencarian API ke cache (selalu bentuk aman POS). */
export async function cacheSearchResults(products: ProductDto[]): Promise<void> {
  for (const p of products) await idbPut("products", sanitizeProduct(p));
}
