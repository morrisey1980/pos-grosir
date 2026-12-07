// lib/domain/types.ts — tipe murni (tanpa I/O). Enum = string union (ADR-3).

export type Role = "OWNER" | "ADMIN" | "KASIR" | "MASTER";

export type PaymentType = "TUNAI" | "TEMPO";
export type SaleStatus = "COMPLETED" | "VOIDED";
export type SaleSource = "ONLINE" | "OFFLINE";
export type PaymentMethod = "TUNAI" | "TRANSFER" | "QRIS" | "LAIN";
export type PaymentKind = "SALE" | "RECEIPT";
export type StockMovementType =
  | "PURCHASE"
  | "SALE"
  | "ADJUSTMENT"
  | "VOID_SALE"
  | "INITIAL";

export const ROLES: readonly Role[] = ["OWNER", "ADMIN", "KASIR", "MASTER"] as const;
export const PAYMENT_TYPES: readonly PaymentType[] = ["TUNAI", "TEMPO"] as const;
export const PAYMENT_METHODS: readonly PaymentMethod[] = ["TUNAI", "TRANSFER", "QRIS", "LAIN"] as const;

export const isRole = (v: unknown): v is Role =>
  v === "OWNER" || v === "ADMIN" || v === "KASIR" || v === "MASTER";

/** Tier harga (bentuk ringkas, sudah termasuk faktor satuan per produk). */
export interface PriceTierInput {
  unitId: string;
  unitCode: string;
  minQty: number;
  minQtyBase: number;
  /** faktor satuan ini pada produk → unitPrice = round(priceAmount / unitFactor) */
  unitFactor: number;
  priceAmount: number;
  priority?: number;
}

/** Harga khusus pelanggan (bentuk ringkas). */
export interface CustomerPriceInput {
  unitId: string;
  unitCode: string;
  minQty: number;
  minQtyBase: number;
  /** faktor satuan ini pada produk (sama dengan tier) */
  unitFactor: number;
  priceAmount: number;
  productId?: string;
}

/** Hasil resolvePrice — unitPrice = harga PER SATUAN DASAR. */
export interface ResolvedPrice {
  unitPrice: number; // harga per satuan dasar (round(priceAmount / factor))
  priceAmount: number; // harga tier per unitId (untuk tampilan)
  tierUnitId: string | null;
  tierUnitCode: string | null;
  source: "CUSTOMER" | "TIER" | "FALLBACK";
}

/** Envelope error kontrak (§3.1 / §3.12). */
export type ApiErrorCode =
  | "INVALID_CREDENTIALS"
  | "RATE_LIMITED"
  | "SESSION_EXPIRED"
  | "UNAUTHENTICATED"
  | "PERMISSION_DENIED"
  | "SCOPE_DENIED"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "SKU_TAKEN"
  | "BARCODE_TAKEN"
  | "USERNAME_TAKEN"
  | "MOQ_VIOLATION"
  | "STOCK_INSUFFICIENT"
  | "CREDIT_LIMIT_EXCEEDED"
  | "PAYMENT_EXCEEDS_REMAINING"
  | "PAYMENT_INSUFFICIENT"
  | "SALE_NOT_TEMPO"
  | "ALREADY_EXISTS"
  | "ALREADY_VOIDED"
  | "PRICE_RECOMPUTED"
  | "SYNC_BATCH_INVALID"
  | "SYNC_IN_PROGRESS"
  | "MAINTENANCE_MODE"
  | "INTERNAL";

/** Status per item batch sync (§5.4) — kontrak TETAP. */
export type SyncItemStatus = "created" | "duplicate" | "recomputed" | "conflict" | "rejected";
