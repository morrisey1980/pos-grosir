// lib/services/sync.ts (M14) — offline sync §5.4–§5.7.
// Server tetap otoritatif: harga dihitung ulang, UUID client jadi idempotency key,
// stok kurang ditolak di dalam transaksi createSale (conflict per item).

import { Prisma } from "@prisma/client";
import { AppError, isAppError } from "@/lib/api/errors";
import {
  saleCreateSchema,
  salePaymentSchema,
  syncBatchSchema,
  z,
} from "@/lib/api/validate";
import type { SessionUser } from "@/lib/auth/session";
import type { SyncItemStatus } from "@/lib/domain/types";
import { has } from "@/lib/permissions";
import { toProductDto, type ProductRow } from "@/lib/serialize/product";
import { productSelect } from "@/lib/serialize/select";
import { toCustomerDto, type CustomerRow } from "@/lib/serialize/customer";
import { db } from "./db";
import { audit, auditDetailData } from "./audit";
import { addPayment } from "./sale";
import { createSale } from "./sale";

export interface SyncResultItem {
  localId: string;
  status: SyncItemStatus;
  saleId?: string;
  paymentId?: string;
  code?: string;
  message?: string;
  serverTotal?: number;
  clientTotal?: number;
  warning?: string;
  retryable?: boolean;
  fields?: Record<string, string>;
}

export interface SyncBatchResult {
  batchId: string;
  deviceId?: string;
  serverReceivedAt: string;
  results: SyncResultItem[];
  status?: "PROCESSING" | "COMPLETED";
  replayed?: boolean;
  replayCount?: number;
}

type BatchInput = z.infer<typeof syncBatchSchema>;

interface StoredBatch extends SyncBatchResult {
  actorId: string | null;
  status: "PROCESSING" | "COMPLETED";
  replayCount: number;
}

/** Tunggu batch yang masih diproses AGAR replay tidak mengembalikan hasil parsial. */
const REPLAY_POLL_INTERVAL_MS = 100;
const REPLAY_POLL_ATTEMPTS = 30; // ≈ 3 detik, lalu minta klien retry dengan batchId baru.
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const isUniqueError = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** Kolom results Json bisa berupa array (Prisma) atau string JSON (data lama). */
function resultsOf(value: Prisma.JsonValue | null | undefined): SyncResultItem[] {
  if (Array.isArray(value)) return value as unknown as SyncResultItem[];
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as SyncResultItem[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

const jsonResults = (results: SyncResultItem[]): Prisma.InputJsonValue =>
  results as unknown as Prisma.InputJsonValue;

function zodFields(issues: { path: (string | number)[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = i.path.length ? i.path.join(".") : "_";
    if (!out[key]) out[key] = i.message;
  }
  return out;
}

function rejected(
  localId: string,
  code: string,
  message: string,
  retryable = false,
  fields?: Record<string, string>
): SyncResultItem {
  return { localId, status: "rejected", code, message, retryable, fields };
}

function conflict(
  localId: string,
  code: string,
  message: string,
  saleId?: string
): SyncResultItem {
  return { localId, status: "conflict", code, message, retryable: false, saleId };
}

function duplicate(localId: string, saleId?: string, message = "sudah pernah diterima"): SyncResultItem {
  return { localId, status: "duplicate", saleId, message };
}

/** Urutkan sesuai waktu transaksi asli agar stok tidak berubah urutan secara aneh (§5.4). */
function occurredOf(item: BatchInput["items"][number]): number {
  const payload = asRecord(item.payload);
  const value = payload?.occurredAt;
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
}

async function activeUser(session: SessionUser): Promise<boolean> {
  const row = await db.user.findUnique({
    where: { id: session.userId },
    select: { isActive: true },
  });
  return !!row?.isActive;
}

function clockSkew(iso: string): boolean {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return true;
  const now = Date.now();
  return t > now + 24 * 60 * 60 * 1000 || t < now - 90 * 24 * 60 * 60 * 1000;
}

async function findBatch(batchId: string): Promise<StoredBatch | null> {
  const row = await db.syncBatch.findUnique({ where: { batchId } });
  if (row) {
    return {
      batchId: row.batchId,
      deviceId: row.deviceId ?? undefined,
      serverReceivedAt: row.serverReceivedAt.toISOString(),
      results: resultsOf(row.results),
      actorId: row.actorId,
      status: row.status as "PROCESSING" | "COMPLETED",
      replayCount: row.replayCount,
    };
  }

  // Fallback: batch yang diproses sebelum tabel SyncBatch ada.
  const legacy = await db.auditLog.findFirst({
    where: { entityType: "SyncBatch", action: "SYNC_BATCH_RECEIVED", entityId: batchId },
    orderBy: { createdAt: "desc" },
  });
  if (!legacy?.detail) return null;
  // AUDIT-01: baris baru menyimpan envelope {__data,__seal}; baris lama JSON polos.
  // Baca payload aslinya tanpa memverifikasi seal (fallback hanya untuk kompatibilitas).
  const detail = auditDetailData(legacy.detail);
  if (!detail) return null;
  try {
    const parsed = JSON.parse(detail) as Omit<SyncBatchResult, "replayed">;
    if (!Array.isArray(parsed.results)) return null;
    return {
      batchId: parsed.batchId,
      deviceId: parsed.deviceId,
      serverReceivedAt: parsed.serverReceivedAt,
      results: parsed.results,
      actorId: legacy.actorId,
      status: "COMPLETED",
      replayCount: 0,
    };
  } catch {
    return null;
  }
}

async function processSale(
  item: BatchInput["items"][number],
  batch: BatchInput,
  session: SessionUser
): Promise<SyncResultItem> {
  const raw = asRecord(item.payload);
  const candidateId = typeof raw?.id === "string" && raw.id ? raw.id : item.localId;
  const or: Prisma.SaleWhereInput[] = [{ id: candidateId }];
  if (typeof raw?.code === "string") or.push({ code: raw.code });

  // 1) Idempotensi — UUID client / kode faktur.
  const exists = await db.sale.findFirst({ where: { OR: or }, select: { id: true } });
  if (exists) return duplicate(item.localId, exists.id);

  if (!(await activeUser(session))) {
    return rejected(item.localId, "SESSION_EXPIRED", "Sesi berakhir, silakan login ulang", true);
  }

  // 2) Validasi Zod di boundary.
  const parsed = saleCreateSchema.safeParse(item.payload);
  if (!parsed.success) {
    return rejected(
      item.localId,
      "VALIDATION_ERROR",
      "Data transaksi tidak valid",
      false,
      zodFields(parsed.error.issues)
    );
  }
  // 3) Clock skew.
  if (clockSkew(parsed.data.occurredAt)) {
    return rejected(
      item.localId,
      "VALIDATION_ERROR",
      "Waktu transaksi di luar rentang yang diizinkan (±24 jam / 90 hari)",
      false,
      { occurredAt: "clock skew" }
    );
  }

  // createSale menolak stok kurang di dalam transaksi (STOCK_INSUFFICIENT) → rollback.
  // Flag klien apa pun sudah dibuang oleh Zod boundary; tidak ada jalur stok minus.
  const created = await createSale(
    {
      ...parsed.data,
      customerId: parsed.data.customerId ?? null,
      source: "OFFLINE",
      syncBatchId: batch.batchId,
    },
    session
  );

  const clientTotal = parsed.data.total;
  const changed =
    created.priceRecomputed || (clientTotal !== undefined && clientTotal !== created.sale.total);
  if (changed) {
    return {
      localId: item.localId,
      status: "recomputed",
      saleId: created.sale.id,
      code: created.sale.code,
      serverTotal: created.sale.total,
      clientTotal,
      warning: "harga dihitung ulang oleh server",
    };
  }
  return {
    localId: item.localId,
    status: "created",
    saleId: created.sale.id,
    code: created.sale.code,
  };
}

const paymentSchema = salePaymentSchema.extend({
  saleId: z.string().min(1, "saleId wajib untuk entri payment"),
});

async function processPayment(
  item: BatchInput["items"][number],
  session: SessionUser
): Promise<SyncResultItem> {
  const raw = asRecord(item.payload);
  const paymentId =
    typeof raw?.id === "string" && raw.id
      ? raw.id
      : typeof raw?.saleId === "string"
        ? item.localId
        : item.localId;

  const exists = await db.payment.findUnique({ where: { id: paymentId }, select: { id: true } });
  if (exists) return duplicate(item.localId);

  // §5.8: penerimaan piutang offline tidak didukung — tetap jaga RBAC di server.
  if (!has(session.role, "receivable.receive")) {
    return rejected(item.localId, "PERMISSION_DENIED", "Hanya Admin/Owner yang dapat menerima pembayaran");
  }
  if (!(await activeUser(session))) {
    return rejected(item.localId, "SESSION_EXPIRED", "Sesi berakhir, silakan login ulang", true);
  }

  const parsed = paymentSchema.safeParse(item.payload);
  if (!parsed.success) {
    return rejected(
      item.localId,
      "VALIDATION_ERROR",
      "Data pembayaran tidak valid",
      false,
      zodFields(parsed.error.issues)
    );
  }
  if (parsed.data.occurredAt && clockSkew(parsed.data.occurredAt)) {
    return rejected(item.localId, "VALIDATION_ERROR", "Waktu pembayaran di luar rentang yang diizinkan");
  }

  const result = await addPayment({
    saleId: parsed.data.saleId,
    input: {
      id: paymentId,
      amount: parsed.data.amount,
      method: parsed.data.method,
      occurredAt: parsed.data.occurredAt,
      note: parsed.data.note ?? null,
    },
    session,
  });
  return { localId: item.localId, status: "created", paymentId: result.payment.id, saleId: parsed.data.saleId };
}

function classifyError(error: unknown, localId: string): SyncResultItem {
  if (!isAppError(error)) {
    return rejected(localId, "INTERNAL", "Gagal memproses item sync", false);
  }
  switch (error.code) {
    case "ALREADY_EXISTS":
      return duplicate(localId);
    case "STOCK_INSUFFICIENT":
    case "MOQ_VIOLATION":
    case "CREDIT_LIMIT_EXCEEDED":
    case "PAYMENT_EXCEEDS_REMAINING":
    case "PAYMENT_INSUFFICIENT":
    case "SALE_NOT_TEMPO":
      return conflict(localId, error.code, error.message);
    case "SESSION_EXPIRED":
    case "UNAUTHENTICATED":
      return rejected(localId, "SESSION_EXPIRED", error.message, true);
    default:
      return rejected(localId, error.code, error.message, false, error.fields);
  }
}

/** Hitung ulang replay untuk batch baru; batch legacy tanpa baris diabaikan. */
async function bumpReplayCount(batchId: string): Promise<void> {
  const row = await db.syncBatch.findUnique({ where: { batchId }, select: { id: true } });
  if (!row) return;
  await db.syncBatch.update({
    where: { batchId },
    data: { replayCount: { increment: 1 } },
  });
}

function assertReplayScope(batch: StoredBatch, session: SessionUser): void {
  if (session.role === "KASIR" && batch.actorId !== session.userId) {
    throw new AppError("SCOPE_DENIED", "Anda hanya dapat melihat batch milik sendiri");
  }
}

async function waitForCompletedBatch(batchId: string): Promise<StoredBatch | null> {
  let latest: StoredBatch | null = null;
  for (let attempt = 0; attempt < REPLAY_POLL_ATTEMPTS; attempt += 1) {
    await sleep(REPLAY_POLL_INTERVAL_MS);
    latest = await findBatch(batchId);
    if (!latest || latest.status === "COMPLETED") return latest;
  }
  return latest;
}

/** Replay hanya boleh mengembalikan hasil lengkap (batch COMPLETED). */
async function replayBatch(
  batch: StoredBatch,
  session: SessionUser
): Promise<SyncBatchResult> {
  assertReplayScope(batch, session);

  let completed = batch;
  if (batch.status === "PROCESSING") {
    const waited = await waitForCompletedBatch(batch.batchId);
    if (!waited || waited.status === "PROCESSING") {
      throw new AppError("SYNC_IN_PROGRESS", "Batch masih diproses, coba lagi");
    }
    completed = waited;
  }

  await bumpReplayCount(batch.batchId);

  return {
    batchId: completed.batchId,
    deviceId: completed.deviceId,
    serverReceivedAt: completed.serverReceivedAt,
    results: completed.results,
    status: "COMPLETED",
    replayed: true,
    replayCount: completed.replayCount + 1,
  };
}

/** POST /api/sync/transactions — selalu 200 per batch, status per item. */
export async function processBatch(
  input: BatchInput,
  session: SessionUser
): Promise<SyncBatchResult> {
  const replay = await findBatch(input.batchId);
  if (replay) return replayBatch(replay, session);

  const serverReceivedAt = new Date().toISOString();

  // Klaim atomik SEBELUM memproses item — P2002 = replay (termasuk replay saat PROCESSING).
  try {
    await db.syncBatch.create({
      data: {
        batchId: input.batchId,
        actorId: session.userId,
        deviceId: input.deviceId ?? null,
        status: "PROCESSING",
        serverReceivedAt: new Date(serverReceivedAt),
      },
    });
  } catch (e) {
    if (isUniqueError(e)) {
      const row = await db.syncBatch.findUnique({ where: { batchId: input.batchId } });
      if (row) {
        const stored = await findBatch(input.batchId);
        if (stored) return await replayBatch(stored, session);
      }
    }
    throw e;
  }

  const results: SyncResultItem[] = [];
  const ordered = [...input.items].sort((a, b) => occurredOf(a) - occurredOf(b));

  for (const item of ordered) {
    try {
      results.push(
        item.kind === "sale"
          ? await processSale(item, input, session)
          : await processPayment(item, session)
      );
    } catch (e) {
      results.push(classifyError(e, item.localId));
    }
    // Simpan inkremental agar replay saat proses masih berjalan melihat hasil yang konsisten.
    await db.syncBatch.update({
      where: { batchId: input.batchId },
      data: { results: jsonResults(results) },
    });
  }

  await db.syncBatch.update({
    where: { batchId: input.batchId },
    data: { status: "COMPLETED", results: jsonResults(results) },
  });

  const payload: SyncBatchResult = {
    batchId: input.batchId,
    deviceId: input.deviceId,
    serverReceivedAt,
    results,
  };
  // Audit hanya pencatatan: kegagalannya tidak boleh menggagalkan batch yang sudah selesai.
  try {
    await audit({
      actor: session,
      action: "SYNC_BATCH_RECEIVED",
      entityType: "SyncBatch",
      entityId: input.batchId,
      detail: { ...payload },
    });
  } catch (e) {
    console.error("[sync] gagal menulis audit SYNC_BATCH_RECEIVED:", e);
  }
  return payload;
}

/** GET /api/sync/status?batchId= — hasil batch untuk resume tab. */
export async function syncStatus(batchId: string, session: SessionUser): Promise<SyncBatchResult> {
  const row = await findBatch(batchId);
  if (!row) throw AppError.notFound("Batch sync tidak ditemukan");
  assertReplayScope(row, session);
  // SCOPE-01: lintas-actor OWNER/ADMIN disengaja dan dicatat. Audit biasa:
  // kegagalan menulis log tidak boleh menggagalkan resume sinkronisasi.
  await audit({
    actor: session,
    action: "SYNC_STATUS_VIEWED",
    entityType: "SyncBatch",
    entityId: batchId,
    detail: { viewerRole: session.role, batchOwnerId: row.actorId },
  });
  return {
    batchId: row.batchId,
    deviceId: row.deviceId,
    serverReceivedAt: row.serverReceivedAt,
    results: row.results,
    status: row.status,
    replayCount: row.replayCount,
  };
}

const customerMasterSelect = {
  id: true,
  code: true,
  name: true,
  phone: true,
  address: true,
  note: true,
  limitPiutang: true,
  limitTempo: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  prices: {
    select: {
      id: true,
      productId: true,
      minQty: true,
      minQtyBase: true,
      priceAmount: true,
      unit: { select: { id: true, code: true } },
      product: { select: { name: true } },
    },
  },
} satisfies Prisma.CustomerSelect;

/** GET /api/sync/master?since= — cache offline (tanpa field rahasia untuk role ≠ OWNER). */
export async function syncMaster(since: string | undefined, session: SessionUser) {
  const sinceDate = since ? new Date(since) : null;
  if (since && (!sinceDate || Number.isNaN(sinceDate.getTime()))) {
    throw new AppError("VALIDATION_ERROR", "since tidak valid", { fields: { since: "ISO 8601" } });
  }
  const productWhere: Prisma.ProductWhereInput = sinceDate
    ? { updatedAt: { gt: sinceDate } }
    : {};
  const customerWhere: Prisma.CustomerWhereInput = sinceDate
    ? { updatedAt: { gt: sinceDate } }
    : {};

  const [productRows, customerRows, units] = await Promise.all([
    has(session.role, "cost.view")
      ? db.product.findMany({
          where: productWhere,
          select: productSelect("OWNER"),
          orderBy: { updatedAt: "asc" },
        })
      : db.product.findMany({
          where: productWhere,
          select: productSelect("KASIR"),
          orderBy: { updatedAt: "asc" },
        }),
    db.customer.findMany({
      where: customerWhere,
      select: customerMasterSelect,
      orderBy: { updatedAt: "asc" },
    }),
    db.unit.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, factor: true, isActive: true },
      orderBy: { code: "asc" },
    }),
  ]);

  const codeById = new Map(units.map((u) => [u.id, u.code]));
  const priceTiers = (productRows as ProductRow[]).flatMap((p) =>
    p.priceTiers.map((t) => ({
      id: t.id,
      productId: p.id,
      unitId: t.unitId,
      unitCode: codeById.get(t.unitId) ?? "",
      minQty: t.minQty,
      minQtyBase: t.minQtyBase,
      priceAmount: t.priceAmount,
      priority: t.priority,
    }))
  );

  return {
    products: (productRows as ProductRow[]).map((p) => toProductDto(p, session.role)),
    customers: (customerRows as CustomerRow[]).map((c) =>
      toCustomerDto({ c, role: session.role })
    ),
    units,
    priceTiers,
    deleted: [] as string[],
    serverTime: new Date().toISOString(),
    reset: false,
  };
}
