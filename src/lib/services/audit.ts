// lib/services/audit.ts — AuditLog append-only (M12, §4.4). INSERT saja.
// AUDIT-01: seal HMAC-SHA256 disimpan sebagai envelope di kolom detail (tanpa migrasi).
// OBS-01: audit() tetap menelan error; auditStrict() melempar AppError("INTERNAL").

import { createHmac, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has } from "@/lib/permissions";
import { db, withTx, type Tx } from "./db";

export type AuditAction =
  | "LOGIN_SUCCESS"
  | "LOGIN_FAILED"
  | "LOGIN_RATE_LIMITED"
  | "LOGOUT"
  | "SALE_CREATED"
  | "SALE_VOIDED"
  | "SALE_EDIT_ATTEMPT"
  | "PRICE_TIER_CHANGED"
  | "CUSTOMER_PRICE_CHANGED"
  | "COST_VIEWED"
  | "COST_ACCESS_DENIED"
  | "PROFIT_REPORT_VIEWED"
  | "ACCESS_DENIED"
  | "RECEIPT_RECEIVED"
  | "STOCK_ADJUSTED"
  | "STOCK_NEGATIVE_FROM_OFFLINE"
  | "PURCHASE_RECEIVED"
  | "USER_CREATED"
  | "USER_PASSWORD_RESET"
  | "USER_ROLE_CHANGED"
  | "SETTINGS_CHANGED"
  | "MAINTENANCE_ENABLED"
  | "MAINTENANCE_DISABLED"
  | "MAINTENANCE_UPDATED"
  | "SYNC_BATCH_RECEIVED"
  | "PRINT_COUNT_INCREMENTED"
  | "SYNC_STATUS_VIEWED";

export type AuditEntityType =
  | "Sale"
  | "Product"
  | "Purchase"
  | "Customer"
  | "Supplier"
  | "User"
  | "Session"
  | "Setting"
  | "Stock"
  | "Receivable"
  | "Report"
  | "SyncBatch"
  | "System";

export interface AuditInput {
  /** null = akses sistem/tanpa login (mis. LOGIN_FAILED) */
  actor: SessionUser | null;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId?: string | null;
  detail?: Record<string, unknown> | string | null;
  ip?: string | null;
  userAgent?: string | null;
}

const MAX_DETAIL = 4 * 1024; // ≤ 4KB
const SEAL_VERSION = 1;
/** Hash awal rantai: baris tersegel pertama wajib menunjuk ke sini. */
export const GENESIS_HASH = "0".repeat(64);

export interface AuditSeal {
  v: 1;
  prevHash: string;
  hash: string;
}

export interface SealedAuditDetail {
  __data: string | null;
  __seal: AuditSeal;
}

/** Urutan field ini adalah kanon HMAC — jangan diubah tanpa migrasi rantai. */
export interface AuditCanonicalRow {
  id: string;
  createdAt: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  __data: string | null;
}

export interface AuditRowForVerification
  extends Omit<AuditCanonicalRow, "createdAt" | "__data"> {
  createdAt: Date | string;
  detail: string | null;
}

export type AuditVerificationResult =
  | { kind: "sealed"; hash: string; prevHash: string }
  | { kind: "legacy" }
  | { kind: "invalid"; reason: "hash-mismatch" | "chain-mismatch" };

const ALERT_ACTIONS: ReadonlySet<AuditAction> = new Set<AuditAction>([
  "ACCESS_DENIED",
  "USER_ROLE_CHANGED",
  "SETTINGS_CHANGED",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Baca __seal dari detail. Baris legacy (JSON polos) menghasilkan null dan
 * sengaja tidak menggagalkan verifikasi.
 */
export function parseAuditSeal(detail: string | null | undefined): AuditSeal | null {
  if (typeof detail !== "string" || !detail) return null;
  try {
    const parsed: unknown = JSON.parse(detail);
    if (!isRecord(parsed)) return null;
    const seal = parsed.__seal;
    if (!isRecord(seal)) return null;
    if (
      seal.v !== SEAL_VERSION ||
      typeof seal.prevHash !== "string" ||
      typeof seal.hash !== "string"
    ) {
      return null;
    }
    return { v: SEAL_VERSION, prevHash: seal.prevHash, hash: seal.hash };
  } catch {
    return null;
  }
}

/** Kembalikan detail asli (__data) untuk tampilan; baris legacy apa adanya. */
export function auditDetailData(detail: string | null | undefined): string | null {
  if (typeof detail !== "string" || !detail) return null;
  if (!parseAuditSeal(detail)) return detail;
  try {
    const parsed = JSON.parse(detail) as Record<string, unknown>;
    const data = parsed.__data;
    if (typeof data === "string") return data;
    if (data == null) return null;
    return JSON.stringify(data);
  } catch {
    return null;
  }
}

function canonicalJson(row: AuditCanonicalRow): string {
  return JSON.stringify({
    id: row.id,
    createdAt: row.createdAt,
    actorId: row.actorId,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    __data: row.__data,
  });
}

export function computeAuditHash(row: AuditCanonicalRow, secret: string): string {
  return createHmac("sha256", secret).update(canonicalJson(row)).digest("hex");
}

/** Verifikasi satu baris terhadap HMAC dan prevHash yang diharapkan. */
export function verifyAuditRow(
  row: AuditRowForVerification,
  secret: string,
  expectedPrevHash: string
): AuditVerificationResult {
  const seal = parseAuditSeal(row.detail);
  if (!seal) return { kind: "legacy" };

  const createdAt =
    row.createdAt instanceof Date
      ? row.createdAt.toISOString()
      : new Date(row.createdAt).toISOString();
  const actual = computeAuditHash(
    {
      id: row.id,
      createdAt,
      actorId: row.actorId,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      __data: auditDetailData(row.detail),
    },
    secret
  );

  if (actual !== seal.hash) return { kind: "invalid", reason: "hash-mismatch" };
  if (seal.prevHash !== expectedPrevHash) {
    return { kind: "invalid", reason: "chain-mismatch" };
  }
  return { kind: "sealed", hash: seal.hash, prevHash: seal.prevHash };
}

function serializeDetail(detail: AuditInput["detail"]): string | null {
  if (detail == null) return null;
  try {
    const s = typeof detail === "string" ? detail : JSON.stringify(detail);
    if (s.length <= MAX_DETAIL) return s;
    return s.slice(0, MAX_DETAIL - 20) + '…"truncate';
  } catch {
    return null;
  }
}

function configuredAuditSecret(): string | null {
  const value = process.env.AUDIT_SECRET;
  return value && value.length > 0 ? value : null;
}

function createData(input: AuditInput) {
  return {
    actorId: input.actor?.userId ?? null,
    actorName: input.actor?.name ?? null,
    actorRole: input.actor?.role ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    detail: serializeDetail(input.detail),
    ip: input.ip ?? input.actor?.ip ?? null,
    userAgent: (input.userAgent ?? input.actor?.userAgent)?.slice(0, 500) ?? null,
  };
}

/** Alert konsol saja: cukup action + entityId, tanpa detail/secret. */
function emitAlert(input: AuditInput): void {
  if (!ALERT_ACTIONS.has(input.action)) return;
  console.warn(`[audit-alert] ${input.action} entityId=${input.entityId ?? "-"}`);
}

/** Klien minimal yang dipakai writer: PrismaClient atau TransactionClient. */
type AuditClient = Pick<Tx, "auditLog">;

/**
 * Inti penulisan audit. Semua baca prevHash + insert memakai `client` yang
 * sama, sehingga bisa dipanggil dengan tx milik caller tanpa nested withTx().
 */
async function writeAuditInClient(
  client: AuditClient,
  input: AuditInput,
  strict: boolean
): Promise<void> {
  try {
    const data = createData(input);
    const secret = configuredAuditSecret();

    if (!secret) {
      if (process.env.NODE_ENV === "production") {
        // Jangan pernah menulis baris unsealed di produksi: audit akan tampak
        // aktif padahal rantai tidak ada. audit() menelan error ini; auditStrict()
        // membungkusnya jadi AppError("INTERNAL").
        console.error("[audit-alert] AUDIT_SECRET_MISSING_IN_PRODUCTION");
        throw new Error("AUDIT_SECRET wajib di produksi untuk seal audit");
      }
      // Kompatibilitas mundur (dev/test hanya): tanpa AUDIT_SECRET, baris
      // ditulis apa adanya seperti implementasi lama (baris legacy tetap
      // terbaca verifier).
      await client.auditLog.create({ data });
    } else {
      const [lastRow, lastSealed] = await Promise.all([
        client.auditLog.findFirst({
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { createdAt: true },
        }),
        client.auditLog.findFirst({
          where: { detail: { contains: '"__seal"' } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { detail: true },
        }),
      ]);

      // id + createdAt dibuat di aplikasi supaya kanon HMAC identik dengan
      // baris yang tersimpan. Timestamp naik agar urutan rantai deterministik.
      const createdAt = new Date(
        Math.max(Date.now(), (lastRow?.createdAt.getTime() ?? 0) + 1)
      );
      const id = randomUUID();
      const prevHash = parseAuditSeal(lastSealed?.detail)?.hash ?? GENESIS_HASH;
      const canonical: AuditCanonicalRow = {
        id,
        createdAt: createdAt.toISOString(),
        actorId: data.actorId,
        action: data.action,
        entityType: data.entityType,
        entityId: data.entityId,
        __data: data.detail,
      };
      const envelope: SealedAuditDetail = {
        __data: data.detail,
        __seal: {
          v: SEAL_VERSION,
          prevHash,
          hash: computeAuditHash(canonical, secret),
        },
      };

      await client.auditLog.create({
        data: { ...data, id, createdAt, detail: JSON.stringify(envelope) },
      });
    }

    emitAlert(input);
  } catch (e) {
    // Perilaku lama dipertahankan: kegagalan audit tidak menggagalkan bisnis,
    // KECUALI produksi tanpa AUDIT_SECRET — itu salah konfigurasi fatal dan
    // tidak boleh ditelan (audit akan tampak aktif padahal rantai tidak ada).
    console.error("[audit] gagal menulis log:", e);
    const misconfiguredProd =
      process.env.NODE_ENV === "production" && configuredAuditSecret() === null;
    if (strict || misconfiguredProd) {
      // Pesan generik: jangan pernah membocorkan secret atau detail ke caller.
      throw new AppError("INTERNAL", "Gagal menulis audit log");
    }
  }
}

async function writeAudit(input: AuditInput, strict: boolean): Promise<void> {
  if (configuredAuditSecret()) {
    // Jalur publik menjaga atomicitas baca prevHash + insert. Pemanggil yang
    // sudah berada di withTx() harus memakai auditStrictInTx() agar tidak
    // membuka transaksi bersarang.
    await withTx((tx) => writeAuditInClient(tx, input, strict));
  } else {
    await writeAuditInClient(db as unknown as AuditClient, input, strict);
  }
}

/** Tulis satu baris audit. Tidak pernah melempar ke caller (jangan gagalkan bisnis utama). */
export async function audit(input: AuditInput): Promise<void> {
  await writeAudit(input, false);
}

/** OBS-01: jalur seal yang sama, tapi kegagalan insert dilempar ke caller. */
export async function auditStrict(input: AuditInput): Promise<void> {
  await writeAudit(input, true);
}

/**
 * OBS-01 untuk caller yang sudah berada di withTx(): audit ikut transaksi
 * bisnis yang sama. Tidak membuka withTx() baru (SQLite menolak transaksi
 * bersarang). prevHash dibaca lewat tx yang sama dengan insert.
 */
export async function auditStrictInTx(
  tx: Tx,
  input: AuditInput
): Promise<void> {
  await writeAuditInClient(tx, input, true);
}

/** GET /api/audit-logs — OWNER saja (§3.10). Envelope seal dibuka untuk tampilan. */
export async function listAuditLogs(
  params: {
    page: number;
    pageSize: number;
    action?: string;
    actorId?: string;
    from?: string;
    to?: string;
  },
  session: SessionUser
) {
  if (!has(session.role, "audit.view")) {
    throw new AppError("PERMISSION_DENIED", "Audit log hanya dapat dilihat Owner");
  }
  const where: Prisma.AuditLogWhereInput = {};
  if (params.action) where.action = params.action;
  if (params.actorId) where.actorId = params.actorId;
  if (params.from || params.to) {
    where.createdAt = {
      ...(params.from ? { gte: new Date(`${params.from}T00:00:00.000`) } : {}),
      ...(params.to ? { lte: new Date(`${params.to}T23:59:59.999`) } : {}),
    };
  }

  const [total, rows] = await Promise.all([
    db.auditLog.count({ where }),
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
      select: {
        id: true,
        actorId: true,
        actorName: true,
        actorRole: true,
        action: true,
        entityType: true,
        entityId: true,
        detail: true,
        ip: true,
        createdAt: true,
      },
    }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      action: r.action,
      actor: r.actorId
        ? { id: r.actorId, name: r.actorName, role: r.actorRole }
        : null,
      entityType: r.entityType,
      entityId: r.entityId,
      // Redaksi: detail maintenance (alasan/aktor) hanya untuk MASTER.
      detail:
        r.action.startsWith("MAINTENANCE_") && session.role !== "MASTER"
          ? null
          : auditDetailData(r.detail),
      ip: r.ip,
      createdAt: r.createdAt.toISOString(),
    })),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}
