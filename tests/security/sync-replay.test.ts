// tests/security/sync-replay.test.ts — regresi P0 SYNC-01 / SYNC-02.
// Integration test: processBatch + DB SQLite test (bukan mock).
// Cleanup lokal hanya untuk baris yang dibuat file ini; cleanup master/transaksi
// tetap dilakukan tests/setup.ts memakai snapshot seed.

import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AppError } from "@/lib/api/errors";
import { db } from "@/lib/services/db";
import { processBatch } from "@/lib/services/sync";
import { productBySku, realSession } from "../helpers/db";

const createdBatchIds: string[] = [];
const createdProductIds: string[] = [];

afterEach(async () => {
  const batchIds = createdBatchIds.splice(0);
  const productIds = createdProductIds.splice(0);
  if (batchIds.length) {
    await db.syncBatch.deleteMany({ where: { batchId: { in: batchIds } } });
  }
  if (productIds.length) {
    // Hanya jika bug rollback gagal: hapus jejak transaksi produk uji ini dulu.
    await db.stockMovement.deleteMany({ where: { productId: { in: productIds } } });
    await db.saleItem.deleteMany({ where: { productId: { in: productIds } } });
    await db.product.deleteMany({ where: { id: { in: productIds } } });
  }
});

function newBatchId(label: string): string {
  const id = `sec-${label}-${randomUUID()}`;
  createdBatchIds.push(id);
  return id;
}

function salePayload(saleId: string, productId: string, qtyUnit = 1) {
  return {
    id: saleId,
    code: `SEC-${saleId.slice(0, 12)}`,
    occurredAt: new Date().toISOString(),
    paymentType: "TUNAI",
    items: [{ productId, unitCode: "PCS", qtyUnit }],
  };
}

function saleItem(localId: string, payload: unknown) {
  return { localId, kind: "sale" as const, payload };
}

describe("SYNC-01 — idempotensi batch sync", () => {
  it("replay batchId yang sama tidak menggandakan transaksi", async () => {
    const session = await realSession("KASIR");
    const product = await productBySku("MIE-001");
    const batchId = newBatchId("replay");
    const saleId = randomUUID();
    const localId = `local-${randomUUID()}`;
    const input = {
      batchId,
      deviceId: "device-awal",
      items: [saleItem(localId, salePayload(saleId, product.id))],
    };

    const before = await db.sale.count();
    const first = await processBatch(input, session);
    expect((await db.sale.count()) - before).toBe(1);
    expect(first.replayed).toBeFalsy();
    expect(first.batchId).toBe(batchId);
    expect(first.results).toHaveLength(1);
    expect(first.results[0]).toMatchObject({
      localId,
      saleId,
      status: expect.stringMatching(/^(created|recomputed)$/),
    });

    const second = await processBatch(
      { ...input, deviceId: "device-replay" },
      session
    );
    expect(second.replayed).toBe(true);
    expect(second.deviceId).toBe("device-awal"); // hasil lama, bukan payload replay
    expect(second.serverReceivedAt).toBe(first.serverReceivedAt);
    expect(second.results).toEqual(first.results);
    expect(await db.sale.count()).toBe(before + 1);

    const row = await db.syncBatch.findUniqueOrThrow({ where: { batchId } });
    expect(row).toMatchObject({ status: "COMPLETED", replayCount: 1 });
    expect(Array.isArray(row.results)).toBe(true);
    expect((row.results as unknown[])).toHaveLength(1);
  });

  it("dua panggilan paralel dengan batchId sama hanya memproses satu sale", async () => {
    const session = await realSession("KASIR");
    const product = await productBySku("MIE-001");
    const batchId = newBatchId("race");
    const saleId = randomUUID();
    const localId = `local-${randomUUID()}`;
    const input = {
      batchId,
      deviceId: "device-race",
      items: [saleItem(localId, salePayload(saleId, product.id))],
    };

    const before = await db.sale.count();
    const [a, b] = await Promise.all([
      processBatch(input, session),
      processBatch(input, session),
    ]);

    // Replay bisa menunggu COMPLETED lalu mengembalikan replayed:true pada
    // kedua respons; yang dijaga adalah invariansi "tanpa duplikat".
    expect([a, b].filter((r) => !r.replayed).length).toBeLessThanOrEqual(1);
    for (const res of [a, b]) {
      expect(Array.isArray(res.results)).toBe(true);
      expect(res.results.length).toBeLessThanOrEqual(1);
    }
    const completed = [a, b].filter((r) => r.results.length === 1);
    expect(completed.length).toBeGreaterThanOrEqual(1);
    expect(completed[0]!.results[0]).toMatchObject({ saleId });
    if (completed.length === 2) expect(a.results).toEqual(b.results);
    expect((await db.sale.count()) - before).toBe(1);

    const row = await db.syncBatch.findUniqueOrThrow({ where: { batchId } });
    expect(row).toMatchObject({ status: "COMPLETED", replayCount: 1 });
    expect(Array.isArray(row.results)).toBe(true);
  });

  it("KASIR tidak boleh mereplay batch milik OWNER (SCOPE_DENIED)", async () => {
    const owner = await realSession("OWNER");
    const kasir = await realSession("KASIR");
    const product = await productBySku("MIE-001");
    const batchId = newBatchId("scope");
    const saleId = randomUUID();
    const localId = `local-${randomUUID()}`;
    const input = {
      batchId,
      deviceId: "device-owner",
      items: [saleItem(localId, salePayload(saleId, product.id))],
    };

    const before = await db.sale.count();
    const first = await processBatch(input, owner);
    expect(first.replayed).toBeFalsy();
    expect((await db.sale.count()) - before).toBe(1);
    expect(
      (await db.syncBatch.findUniqueOrThrow({ where: { batchId } })).actorId
    ).toBe(owner.userId);

    let error: unknown;
    try {
      await processBatch(input, kasir);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: "SCOPE_DENIED" });
    expect((await db.sale.count()) - before).toBe(1);
    expect(await db.sale.count({ where: { id: saleId } })).toBe(1);
  });
});

describe("SYNC-02 — stok kurang ditolak tanpa commit", () => {
  it("qty melebihi stok → conflict STOCK_INSUFFICIENT, sale & mutasi tidak tersimpan", async () => {
    const session = await realSession("KASIR");
    const pcs = await db.unit.findUniqueOrThrow({ where: { code: "PCS" } });
    const product = await db.product.create({
      data: {
        sku: `SEC-${randomUUID().slice(0, 12)}`,
        name: "Produk stok satu (uji regresi)",
        baseUnitId: pcs.id,
        stockBase: 1,
        moqBase: 1,
        priceTiers: {
          create: {
            unitId: pcs.id,
            minQty: 1,
            minQtyBase: 1,
            priceAmount: 10_000,
          },
        },
      },
    });
    createdProductIds.push(product.id);

    const batchId = newBatchId("stock");
    const saleId = randomUUID();
    const localId = `local-${randomUUID()}`;
    const payload = {
      ...salePayload(saleId, product.id, 5),
      // Flag klien lama harus tetap dibuang: tidak boleh mengizinkan stok minus.
      allowNegativeStock: true,
    };

    const result = await processBatch(
      { batchId, items: [saleItem(localId, payload)] },
      session
    );

    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({
      localId,
      status: "conflict",
      code: "STOCK_INSUFFICIENT",
      retryable: false,
    });
    expect(await db.sale.count({ where: { id: saleId } })).toBe(0);
    expect(await db.sale.count({ where: { syncBatchId: batchId } })).toBe(0);
    expect(
      (await db.product.findUniqueOrThrow({ where: { id: product.id } })).stockBase
    ).toBe(1);
    expect(
      await db.stockMovement.count({ where: { refType: "Sale", refId: saleId } })
    ).toBe(0);
  });
});

describe("SYNC-01 — fallback detail AuditLog (legacy + envelope AUDIT-01)", () => {
  const legacyResults = [
    { localId: "legacy-item-1", status: "created" as const, saleId: "legacy-sale-1" },
  ];

  function legacyPayload(batchId: string) {
    return {
      batchId,
      deviceId: "legacy-device",
      serverReceivedAt: "2026-11-29T00:00:00.000Z",
      results: legacyResults,
    };
  }

  async function writeLegacyAudit(batchId: string, detail: string, actorId: string) {
    await db.auditLog.create({
      data: {
        id: `legacy-${randomUUID()}`,
        actorId,
        action: "SYNC_BATCH_RECEIVED",
        entityType: "SyncBatch",
        entityId: batchId,
        detail,
      },
    });
  }

  it.each(["legacy-plain", "sealed-envelope"] as const)(
    "%s tetap bisa di-replay tanpa membuat baris SyncBatch baru",
    async (format) => {
      const owner = await realSession("OWNER");
      const batchId = newBatchId(format);
      const payload = legacyPayload(batchId);
      const detail =
        format === "legacy-plain"
          ? JSON.stringify(payload)
          : JSON.stringify({
              __data: JSON.stringify(payload),
              // Seal tidak diverifikasi di fallback; cukup berbentuk envelope.
              __seal: { v: 1, prevHash: "0".repeat(64), hash: "test-only-hash" },
            });
      await writeLegacyAudit(batchId, detail, owner.userId);

      const replay = await processBatch({ batchId, items: [] }, owner);

      expect(replay).toMatchObject({
        batchId,
        deviceId: "legacy-device",
        status: "COMPLETED",
        replayed: true,
        replayCount: 1,
      });
      expect(replay.results).toEqual(legacyResults);
      // Fallback historis tidak boleh mengubah tabel SyncBatch / klaim atomik P0.
      expect(await db.syncBatch.findUnique({ where: { batchId } })).toBeNull();
      expect(await db.sale.count({ where: { syncBatchId: batchId } })).toBe(0);
    }
  );
});
