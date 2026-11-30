// tests/security/print-count-audit.test.ts — PRINT-01: audit cetak ulang.
// Integration test memakai route asli + session cookie asli (bukan mock).

import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/sales/[id]/print-count/route";
import { auditDetailData } from "@/lib/services/audit";
import { db } from "@/lib/services/db";
import { ctx, json, request, signIn } from "../helpers/api";
import { findUser } from "../helpers/db";

const createdSaleIds: string[] = [];

/** Smoke sale dengan printCount awal bukan nol agar diff before/after teruji. */
async function createSale(createdBy: string, printCount: number): Promise<string> {
  const id = `print-count-${randomUUID()}`;
  await db.sale.create({
    data: {
      id,
      code: `PRINT-${randomUUID()}`,
      createdBy,
      paymentType: "TUNAI",
      occurredAt: new Date("2026-11-30T00:00:00.000Z"),
      printCount,
    },
  });
  createdSaleIds.push(id);
  return id;
}

async function printCountOf(saleId: string): Promise<number> {
  const row = await db.sale.findUniqueOrThrow({
    where: { id: saleId },
    select: { printCount: true },
  });
  return row.printCount;
}

async function auditRows(saleId: string) {
  return db.auditLog.findMany({
    where: {
      action: "PRINT_COUNT_INCREMENTED",
      entityType: "Sale",
      entityId: saleId,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

function detailData(row: { detail: string | null }): Record<string, unknown> {
  const text = auditDetailData(row.detail);
  if (!text) throw new Error("detail audit kosong");
  return JSON.parse(text) as Record<string, unknown>;
}

afterEach(async () => {
  // Bersihkan smoke data test ini (global setup juga Reset, tapi ini eksplisit).
  const ids = createdSaleIds.splice(0);
  if (ids.length === 0) return;
  await db.auditLog.deleteMany({ where: { entityType: "Sale", entityId: { in: ids } } });
  await db.sale.deleteMany({ where: { id: { in: ids } } });
});

describe("PRINT-01 — audit cetak ulang", () => {
  it("KASIR pada transaksi sendiri: 200, counter +1, tepat 1 audit before/after", async () => {
    const { cookie, session } = await signIn("KASIR");
    const saleId = await createSale(session.userId, 2);

    const res = await POST(
      request("POST", `/api/sales/${saleId}/print-count`, { cookie }),
      ctx({ id: saleId })
    );
    const body = await json<{ saleId: string; printCount: number }>(res);

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data).toEqual({ saleId, printCount: 3 });
    expect(await printCountOf(saleId)).toBe(3);

    const rows = await auditRows(saleId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: session.userId,
      actorRole: "KASIR",
      action: "PRINT_COUNT_INCREMENTED",
      entityType: "Sale",
      entityId: saleId,
    });
    expect(detailData(rows[0]!)).toEqual({ before: 2, after: 3 });
  });

  it("KASIR lintas-user: 403 SCOPE_DENIED, counter & audit tidak berubah", async () => {
    const owner = await findUser("owner");
    const saleId = await createSale(owner.id, 4);
    const { cookie } = await signIn("KASIR");
    const auditBefore = await db.auditLog.count();

    const res = await POST(
      request("POST", `/api/sales/${saleId}/print-count`, { cookie }),
      ctx({ id: saleId })
    );
    const body = await json(res);

    expect(res.status).toBe(403);
    expect(body.ok).toBe(false);
    expect(body.error?.code).toBe("SCOPE_DENIED");
    expect(await printCountOf(saleId)).toBe(4);
    expect(await auditRows(saleId)).toHaveLength(0);
    expect(await db.auditLog.count()).toBe(auditBefore);
  });

  it.each(["OWNER", "ADMIN"] as const)("%s lintas-user: 200 + audit", async (role) => {
    const kasir = await findUser("kasir1");
    const saleId = await createSale(kasir.id, 1);
    const { cookie, session } = await signIn(role);

    const res = await POST(
      request("POST", `/api/sales/${saleId}/print-count`, { cookie }),
      ctx({ id: saleId })
    );
    const body = await json<{ saleId: string; printCount: number }>(res);

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data?.printCount).toBe(2);
    expect(await printCountOf(saleId)).toBe(2);

    const rows = await auditRows(saleId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: session.userId,
      actorRole: role,
      action: "PRINT_COUNT_INCREMENTED",
      entityType: "Sale",
      entityId: saleId,
    });
    expect(detailData(rows[0]!)).toEqual({ before: 1, after: 2 });
  });
});
