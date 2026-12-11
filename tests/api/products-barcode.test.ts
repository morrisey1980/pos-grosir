// tests/api/products-barcode.test.ts — GET /api/products/barcode/:code.
// Integration memakai route handler asli + cookie sesi asli (helper signIn).
// Fokus: lookup barcode, fallback SKU (case), 404, dan tidak bocornya data modal.

import { describe, expect, it } from "vitest";
import { GET as getByBarcode } from "@/app/api/products/barcode/[code]/route";
import { db } from "@/lib/services/db";
import type { ProductDto } from "@/lib/serialize/product";
import { ctx, json, request, signIn } from "../helpers/api";
import { productBySku } from "../helpers/db";

const COST_KEYS = ["costPrice", "lastCostPrice", "unitCost", "profit", "margin"] as const;

async function lookup(code: string, cookie: string) {
  return getByBarcode(
    request("GET", `/api/products/barcode/${encodeURIComponent(code)}`, { cookie }),
    ctx({ code })
  );
}

describe("GET /api/products/barcode/:code", () => {
  it("lookup barcode asli → 200 dan barcode sesuai", async () => {
    const { cookie } = await signIn("OWNER");
    const seeded = await productBySku("MIE-001");

    const res = await lookup(seeded.barcode!, cookie);
    const body = await json<{ product: ProductDto }>(res);

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data?.product.id).toBe(seeded.id);
    expect(body.data?.product.barcode).toBe(seeded.barcode);
  });

  it.each(["MIE-001", "mie-001"])(
    "lookup SKU %s → 200 dan id produk benar",
    async (code) => {
      const { cookie } = await signIn("KASIR");
      const seeded = await productBySku("MIE-001");

      const res = await lookup(code, cookie);
      const body = await json<{ product: ProductDto }>(res);

      expect(res.status).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.data?.product.id).toBe(seeded.id);
    }
  );

  it("kode tidak dikenal → 404 NOT_FOUND", async () => {
    const { cookie } = await signIn("KASIR");

    const res = await lookup("TIDAK-ADA-999", cookie);
    const body = await json(res);

    expect(res.status).toBe(404);
    expect(body.ok).toBe(false);
    expect(body.error?.code).toBe("NOT_FOUND");
  });

  it.each(["KASIR", "ADMIN"] as const)(
    "%s tidak menerima field modal pada respons lookup",
    async (role) => {
      const { cookie } = await signIn(role);
      const seeded = await productBySku("MIE-001");

      const res = await lookup(seeded.barcode!, cookie);
      const body = await json<{ product: ProductDto }>(res);

      expect(res.status).toBe(200);
      const product = body.data?.product as unknown as Record<string, unknown>;
      for (const key of COST_KEYS) {
        expect(product, key).not.toHaveProperty(key);
      }
      const raw = JSON.stringify(body);
      for (const key of COST_KEYS) {
        expect(raw, key).not.toContain(`"${key}"`);
      }
    }
  );

  it("barcode produk A yang sama dengan SKU produk B → barcode menang (A)", async () => {
    const a = await productBySku("MIE-001");
    const b = await productBySku("MNY-002");
    const { cookie } = await signIn("KASIR");

    // Mutasi sementara: barcode A dibuat persis sama dengan SKU B.
    const originalBarcode = a.barcode;
    try {
      await db.product.update({
        where: { id: a.id },
        data: { barcode: b.sku },
      });

      const res = await lookup(b.sku, cookie);
      const body = await json<{ product: ProductDto }>(res);

      expect(res.status).toBe(200);
      expect(body.data?.product.id).toBe(a.id);
      expect(body.data?.product.id).not.toBe(b.id);
    } finally {
      await db.product.update({
        where: { id: a.id },
        data: { barcode: originalBarcode },
      });
    }
  });
});
