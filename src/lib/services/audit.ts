// lib/services/audit.ts — AuditLog append-only (M12, §4.4). INSERT saja.

import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { has } from "@/lib/permissions";
import { db } from "./db";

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
  | "SYNC_BATCH_RECEIVED";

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

/** Tulis satu baris audit. Tidak pernah melempar ke caller (jangan gagalkan bisnis utama). */
export async function audit(input: AuditInput): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        actorId: input.actor?.userId ?? null,
        actorName: input.actor?.name ?? null,
        actorRole: input.actor?.role ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        detail: serializeDetail(input.detail),
        ip: input.ip ?? input.actor?.ip ?? null,
        userAgent: (input.userAgent ?? input.actor?.userAgent)?.slice(0, 500) ?? null,
      },
    });
  } catch (e) {
    console.error("[audit] gagal menulis log:", e);
  }
}

/** GET /api/audit-logs — OWNER saja (§3.10). Detail sudah disimpan sebagai JSON string. */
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
      detail: r.detail,
      ip: r.ip,
      createdAt: r.createdAt.toISOString(),
    })),
    total,
    page: params.page,
    pageSize: params.pageSize,
  };
}
