// tests/security/audit-strict.test.ts — OBS-01: audit() menelan error,
// auditStrict() melempar AppError INTERNAL tanpa membocorkan secret.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  audit,
  auditStrict,
  auditStrictInTx,
  parseAuditSeal,
} from "@/lib/services/audit";
import { db, type Tx } from "@/lib/services/db";

const SECRET = "test-only-audit-secret-strict-0123456789abcdef";
vi.stubEnv("AUDIT_SECRET", SECRET);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * withTx() memakai client transaksi. Untuk test, callback dijalankan dengan
 * db biasa agar spy pada db.auditLog.create benar-benar terpakai.
 */
function mockInsertGagal() {
  const create = vi
    .spyOn(db.auditLog, "create")
    .mockRejectedValue(new Error("simulasi insert gagal"));
  vi.spyOn(db, "$transaction").mockImplementation(
    ((fn: (client: typeof db) => Promise<unknown>) => fn(db)) as unknown as typeof db.$transaction
  );
  return create;
}

/** Helper ini harus gagal keras bila ada kode yang membuka transaksi baru. */
function mockTransactionDilarang() {
  return vi.spyOn(db, "$transaction").mockImplementation(
    (() => {
      throw new Error("nested $transaction tidak boleh dipanggil");
    }) as unknown as typeof db.$transaction
  );
}

const tx = db as unknown as Tx;

describe("OBS-01 — auditStrict", () => {
  it("audit() tetap resolve meski insert gagal", async () => {
    const create = mockInsertGagal();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      audit({
        actor: null,
        action: "LOGIN_SUCCESS",
        entityType: "Session",
        detail: { username: "user-uji" },
      })
    ).resolves.toBeUndefined();

    expect(create).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("auditStrict() melempar AppError INTERNAL tanpa secret di error", async () => {
    mockInsertGagal();
    vi.spyOn(console, "error").mockImplementation(() => {});

    let caught: unknown;
    try {
      await auditStrict({
        actor: null,
        action: "USER_ROLE_CHANGED",
        entityType: "User",
        entityId: "user-uji",
        detail: { after: "ADMIN" },
      });
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).toMatchObject({
      name: "AppError",
      code: "INTERNAL",
      status: 500,
    });
    expect((caught as Error).message).not.toContain(SECRET);
    expect(String(caught)).not.toContain(SECRET);
    expect(JSON.stringify(caught)).not.toContain(SECRET);
  });

  it("auditStrict() sukses menulis baris tersegel", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(
      auditStrict({
        actor: null,
        action: "USER_ROLE_CHANGED",
        entityType: "User",
        entityId: "user-uji-sukses",
        detail: { after: "ADMIN" },
      })
    ).resolves.toBeUndefined();

    const row = await db.auditLog.findFirstOrThrow({
      where: { entityId: "user-uji-sukses" },
    });
    expect(parseAuditSeal(row.detail)?.v).toBe(1);
    expect(row.detail).not.toContain(SECRET);
  });
});

describe("OBS-01 — auditStrictInTx", () => {
  it("memakai tx yang diberikan, merangkai prevHash, tanpa nested transaction", async () => {
    const transaction = mockTransactionDilarang();
    const create = vi.spyOn(db.auditLog, "create");
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await auditStrictInTx(tx, {
      actor: null,
      action: "STOCK_ADJUSTED",
      entityType: "Stock",
      entityId: "tx-1",
      detail: { delta: 1 },
    });
    await auditStrictInTx(tx, {
      actor: null,
      action: "STOCK_ADJUSTED",
      entityType: "Stock",
      entityId: "tx-2",
      detail: { delta: 2 },
    });

    expect(transaction).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(2);

    const first = await db.auditLog.findFirstOrThrow({
      where: { entityId: "tx-1" },
    });
    const second = await db.auditLog.findFirstOrThrow({
      where: { entityId: "tx-2" },
    });
    const firstSeal = parseAuditSeal(first.detail);
    const secondSeal = parseAuditSeal(second.detail);
    expect(firstSeal?.v).toBe(1);
    expect(secondSeal?.prevHash).toBe(firstSeal?.hash);
    expect(second.detail).not.toContain(SECRET);
  });

  it("melempar AppError INTERNAL bila insert pada tx gagal", async () => {
    const create = vi
      .spyOn(db.auditLog, "create")
      .mockRejectedValue(new Error("simulasi insert gagal pada tx"));
    const transaction = mockTransactionDilarang();
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      auditStrictInTx(tx, {
        actor: null,
        action: "USER_ROLE_CHANGED",
        entityType: "User",
        entityId: "user-uji-tx",
        detail: { after: "ADMIN" },
      })
    ).rejects.toMatchObject({ name: "AppError", code: "INTERNAL", status: 500 });

    expect(create).toHaveBeenCalledTimes(1);
    expect(transaction).not.toHaveBeenCalled();
  });
});
