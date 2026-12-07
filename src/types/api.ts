// src/types/api.ts — DTO sisi client sesuai ARCHITECTURE.md §3 (manual, type-safe).
// TIDAK ada field rahasia di sini: costPrice/profit hanya opsional & hanya dipakai OWNER.

import type { Permission, Role } from "@/lib/permissions";

export interface ApiEnvelope<T> {
  ok: true;
  data: T;
  meta?: { page: number; pageSize: number; total: number };
}

export interface ApiErrorBody {
  ok: false;
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
  };
}

export interface MaintenanceStatus {
  active: boolean;
  reason?: string | null;
  detail?: string | null;
  startedAt?: string | null;
  startedBy?: string | null;
}

export interface MeData {
  user: {
    id: string;
    username: string;
    name: string;
    role: Role;
    mustChangePassword: boolean;
  };
  permissions: Permission[];
  shift: { startedAt: string };
  maintenance?: MaintenanceStatus;
}

export interface UnitDto {
  id?: string;
  code: string;
  name: string;
  factor?: number;
}

export interface PriceTierDto {
  id?: string;
  unitId?: string;
  unitCode: string;
  minQty: number;
  minQtyBase: number;
  priceAmount: number;
}

export interface ProductDto {
  id: string;
  sku: string;
  name: string;
  barcode: string | null;
  description?: string | null;
  baseUnit: UnitDto;
  units: { unit: UnitDto; factor: number; isDefault: boolean }[];
  priceTiers: PriceTierDto[];
  stockBase: number;
  minStock: number;
  moqBase: number;
  isActive: boolean;
  supplierId?: string | null;
  supplier?: { id: string; name: string } | null;
  /** ⚠️ Hanya ada bila server mengirim (role OWNER). Jangan cache untuk role lain. */
  costPrice?: number;
  lastCostPrice?: number;
  lowStock?: boolean;
}

export interface CustomerPriceDto {
  id?: string;
  productId: string;
  product?: string;
  unitCode: string;
  minQty?: number;
  priceAmount: number;
  note?: string | null;
}

export interface CustomerDto {
  id: string;
  code: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  note?: string | null;
  limitPiutang: number;
  limitTempo: number;
  outstanding?: number;
  creditAvailable?: number;
  appliedPrices?: CustomerPriceDto[];
  isActive?: boolean;
  totalSales?: number;
  lastSaleAt?: string | null;
}

export interface SupplierDto {
  id: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  note?: string | null;
  isActive?: boolean;
}

export interface SaleItemDto {
  id?: string;
  productId: string;
  productName: string;
  sku?: string;
  unitCode: string;
  qtyUnit: number;
  qtyBase: number;
  unitPrice: number;
  priceAmount: number;
  tierUnitCode?: string | null;
  discount: number;
  total: number;
  costPrice?: number;
  profit?: number;
}

export interface ReceivableDto {
  saleId: string;
  customer?: string | null;
  total: number;
  paid: number;
  remaining: number;
  dueDate: string | null;
  isOverdue: boolean;
}

export interface SaleDetailDto {
  id: string;
  code: string;
  customerId: string | null;
  customerName: string | null;
  paymentType: "TUNAI" | "TEMPO" | string;
  status: "COMPLETED" | "VOIDED" | string;
  source?: string;
  subtotal: number;
  lineDiscount: number;
  globalDiscount: number;
  total: number;
  paidAmount: number;
  change: number;
  occurredAt: string;
  dueDate: string | null;
  isOverdue?: boolean;
  createdBy?: string;
  cashier?: { id: string; name: string } | null;
  printCount: number;
  note?: string | null;
  items: SaleItemDto[];
  receivable: ReceivableDto | null;
  profit?: number;
  voidReason?: string | null;
}

export interface SaleListItemDto {
  id: string;
  code: string;
  occurredAt: string;
  customerName: string | null;
  customerId?: string | null;
  cashier?: { id: string; name: string } | null;
  paymentType: string;
  status: string;
  total: number;
  paidAmount: number;
  remaining: number;
  isOverdue: boolean;
  itemCount: number;
  printCount: number;
}

export interface SaleInput {
  id: string;
  code: string;
  occurredAt: string;
  customerId: string | null;
  paymentType: "TUNAI" | "TEMPO";
  globalDiscount: number;
  note: string;
  items: {
    productId: string;
    unitCode: string;
    qtyUnit: number;
    qtyBase: number;
    discount: number;
  }[];
  initialPayment: { id: string; method: "TUNAI" | "TRANSFER" | "QRIS" | "LAIN"; amount: number };
  total: number;
}

export interface PaymentInput {
  id: string;
  amount: number;
  method: "TUNAI" | "TRANSFER" | "QRIS" | "LAIN";
  occurredAt: string;
  note: string;
}

export interface ReceivableItemDto {
  saleId: string;
  code: string;
  customerId: string;
  customerName: string;
  total: number;
  paid: number;
  remaining: number;
  dueDate: string | null;
  daysOverdue: number;
  payments: {
    id: string;
    amount: number;
    method?: string;
    occurredAt: string;
    receiver?: { name: string } | null;
  }[];
}

export interface ReceivableSummaryDto {
  totalReceivable: number;
  overdue: number;
  byCustomer: {
    customerId: string;
    name: string;
    outstanding: number;
    oldestDueDate: string | null;
  }[];
}

export interface ReceivableListData {
  summary?: ReceivableSummaryDto;
  items: ReceivableItemDto[];
}

export interface StockReportItem {
  productId: string;
  sku: string;
  name: string;
  stockBase: number;
  minStock: number;
  unit: string;
  belowMin: boolean;
  costPrice?: number;
  stockValue?: number;
}

export interface StockReportData {
  items: StockReportItem[];
  generatedAt?: string;
  costValue?: number;
}

export interface StockMovementDto {
  id: string;
  type: string;
  qtyDelta: number;
  balanceAfter: number;
  refType?: string | null;
  refId?: string | null;
  note?: string | null;
  createdAt: string;
  user?: { name: string } | null;
}

export interface ReportRow {
  key: string;
  label: string;
  transactionCount?: number;
  qty?: number;
  gross?: number;
  discount?: number;
  net?: number;
  cash?: number;
  credit?: number;
  revenue?: number;
  cogs?: number;
  grossProfit?: number;
  marginPct?: number;
}

export interface ReportData {
  rows: ReportRow[];
  totals: Partial<ReportRow>;
}

export interface UserDto {
  id: string;
  username: string;
  name: string;
  role: Role;
  isActive: boolean;
  mustChangePassword?: boolean;
  createdAt?: string;
}

export interface SettingDto {
  key: string;
  value: string;
}

export interface AuditLogDto {
  id: string;
  action: string;
  actor?: { id: string; name: string; role: Role } | null;
  actorName?: string | null;
  actorRole?: string | null;
  entityType: string;
  entityId?: string | null;
  detail?: string | null;
  ip?: string | null;
  createdAt: string;
}

export type SyncItemStatus = "created" | "duplicate" | "recomputed" | "conflict" | "rejected";

export interface SyncResultItem {
  localId: string;
  status: SyncItemStatus;
  saleId?: string;
  code?: string;
  serverTotal?: number;
  clientTotal?: number;
  warning?: string;
  message?: string;
  codeError?: string;
  retryable?: boolean;
}

export interface SyncBatchResponse {
  batchId: string;
  serverReceivedAt: string;
  results: SyncResultItem[];
  deviceId?: string;
  status?: "PROCESSING" | "COMPLETED";
  replayed?: boolean;
  replayCount?: number;
}

/** Entri antrean IndexedDB (store `outbox`). */
export interface OutboxEntry {
  localId: string;
  kind: "sale" | "payment";
  payload: SaleInput | PaymentInput;
  createdAt: string;
  attempts: number;
  lastError?: string;
  state: "pending" | "sending" | "acked" | "failed";
  code: string;
  total: number;
  syncedStatus?: SyncItemStatus;
}

/** Snapshot transaksi lokal (store `sales`) agar struk bisa dicetak saat offline. */
export interface LocalSale {
  id: string;
  code: string;
  occurredAt: string;
  total: number;
  customerName: string | null;
  paymentType: string;
  items: SaleItemDto[];
  printCount: number;
  pending: boolean;
}
