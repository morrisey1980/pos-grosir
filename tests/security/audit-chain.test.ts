// tests/security/audit-chain.test.ts — AUDIT-01: seal HMAC + rantai prevHash.
// Integration test memakai DB test (bukan mock). Secret di-stub di file ini
// supaya tidak bergantung pada .env.

import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  GENESIS_HASH,
  audit,
  computeAuditHash,
  listAuditLogs,
  parseAuditSeal,
  verifyAuditRow,
  type AuditRowForVerification,
} from "@/lib/services/audit";
import { db } from "@/lib/services/db";
import { realSession } from "../helpers/db";

const SECRET = "test-only-audit-secret-0123456789abcdef0123456789abcdef";
vi.stubEnv("AUDIT_SECRET", SECRET);

const ROW_SELECT = {
  id: true,
  createdAt: true,
  actorId: true,
  action: true,
  entityType: true,
  entityId: true,
  detail: true,
} as const;

type SealRow = {
  id: string;
  createdAt: Date;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  detail: string | null;
};

function forVerification(row: SealRow): AuditRowForVerification {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

async function sealedRows(): Promise<SealRow[]> {
  return db.auditLog.findMany({
    where: { detail: { contains: '"__seal"' } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: ROW_SELECT,
  });
}

/** Meniru scripts/verify-audit.ts: kumpulkan baris yang gagal verifikasi. */
function chainFailures(rows: SealRow[]): string[] {
  const failures: string[] = [];
  let expectedPrev = GENESIS_HASH;
  for (const row of rows) {
    const result = verifyAuditRow(forVerification(row), SECRET, expectedPrev);
    if (result.kind === "invalid") failures.push(`${row.id}:${result.reason}`);
    if (result.kind === "sealed") expectedPrev = result.hash;
  }
  return failures;
}

describe("AUDIT-01 — hash chain audit", () => {
  it("baris tersegel membentuk rantai HMAC yang valid", async () => {
    await audit({
      actor: null,
      action: "SETTINGS_CHANGED",
      entityType: "Setting",
      entityId: "setting-1",
      detail: { storeName: "Toko A" },
    });
    await audit({
      actor: null,
      action: "USER_ROLE_CHANGED",
      entityType: "User",
      entityId: "user-1",
      detail: { before: "KASIR", after: "ADMIN" },
    });
    await audit({
      actor: null,
      action: "LOGIN_SUCCESS",
      entityType: "Session",
      detail: null,
    });

    const rows = await sealedRows();
    expect(rows).toHaveLength(3);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);

    const firstSeal = parseAuditSeal(rows[0]!.detail);
    expect(firstSeal?.v).toBe(1);
    expect(firstSeal?.prevHash).toBe(GENESIS_HASH);
    expect(parseAuditSeal(rows[1]!.detail)?.prevHash).toBe(firstSeal?.hash);
    expect(chainFailures(rows)).toEqual([]);

    // Kanon memakai id + createdAt yang dikirim aplikasi ke Prisma.
    const envelope = JSON.parse(rows[0]!.detail!) as { __data: string | null };
    expect(
      computeAuditHash(
        {
          id: rows[0]!.id,
          createdAt: rows[0]!.createdAt.toISOString(),
          actorId: rows[0]!.actorId,
          action: rows[0]!.action,
          entityType: rows[0]!.entityType,
          entityId: rows[0]!.entityId,
          __data: envelope.__data,
        },
        SECRET
      )
    ).toBe(firstSeal?.hash);
  });

  it("perubahan detail atau action langsung di DB terdeteksi", async () => {
    await audit({
      actor: null,
      action: "SETTINGS_CHANGED",
      entityType: "Setting",
      entityId: "setting-2",
      detail: { discount: 10 },
    });
    await audit({
      actor: null,
      action: "USER_ROLE_CHANGED",
      entityType: "User",
      entityId: "user-2",
      detail: { before: "KASIR", after: "ADMIN" },
    });

    const rows = await sealedRows();
    const target = rows[1]!;
    const expectedPrev = parseAuditSeal(rows[0]!.detail)?.hash ?? GENESIS_HASH;
    const envelope = JSON.parse(target.detail!) as Record<string, unknown>;

    await db.auditLog.update({
      where: { id: target.id },
      data: {
        detail: JSON.stringify({ ...envelope, __data: '{"discount":99}' }),
      },
    });
    let tampered = await db.auditLog.findUniqueOrThrow({
      where: { id: target.id },
      select: ROW_SELECT,
    });
    expect(verifyAuditRow(forVerification(tampered), SECRET, expectedPrev)).toMatchObject({
      kind: "invalid",
      reason: "hash-mismatch",
    });

    // Pulihkan detail, lalu ubah action saja.
    await db.auditLog.update({
      where: { id: target.id },
      data: { detail: target.detail, action: "LOGIN_SUCCESS" },
    });
    tampered = await db.auditLog.findUniqueOrThrow({
      where: { id: target.id },
      select: ROW_SELECT,
    });
    expect(verifyAuditRow(forVerification(tampered), SECRET, expectedPrev)).toMatchObject({
      kind: "invalid",
      reason: "hash-mismatch",
    });
  });

  it("baris yang dihapus memutus rantai dan terdeteksi", async () => {
    for (const id of ["a", "b", "c"]) {
      await audit({
        actor: null,
        action: "STOCK_ADJUSTED",
        entityType: "Stock",
        entityId: id,
        detail: { delta: 1 },
      });
    }

    const rows = await sealedRows();
    expect(rows).toHaveLength(3);
    await db.auditLog.delete({ where: { id: rows[1]!.id } });

    const remaining = await sealedRows();
    expect(remaining).toHaveLength(2);
    expect(chainFailures(remaining)).toEqual([
      `${remaining[1]!.id}:chain-mismatch`,
    ]);
  });

  it("baris legacy JSON polos tetap terbaca; seal tidak ditampilkan ke Owner", async () => {
    const legacyDetail = JSON.stringify({ username: "legacy-user", retryAfter: 42 });
    await db.auditLog.create({
      data: {
        id: `legacy-${randomUUID()}`,
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
        actorId: null,
        action: "LOGIN_FAILED",
        entityType: "Session",
        detail: legacyDetail,
      },
    });
    await audit({
      actor: null,
      action: "SETTINGS_CHANGED",
      entityType: "Setting",
      entityId: "setting-3",
      detail: { theme: "dark" },
    });

    const result = await listAuditLogs(
      { page: 1, pageSize: 10 },
      await realSession("OWNER")
    );
    expect(result.total).toBe(2);
    expect(result.items.find((i) => i.action === "LOGIN_FAILED")?.detail).toBe(
      legacyDetail
    );
    expect(result.items.find((i) => i.action === "SETTINGS_CHANGED")?.detail).toBe(
      JSON.stringify({ theme: "dark" })
    );
    expect(JSON.stringify(result.items)).not.toContain("__seal");
    expect(chainFailures(await sealedRows())).toEqual([]);
  });
});
