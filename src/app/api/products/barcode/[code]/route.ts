// GET /api/products/barcode/:code — scanner HID. Segmen statis `barcode`
// lebih spesifik dari `[id]`, jadi Next.js memilih route ini lebih dulu.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { getByBarcode } from "@/lib/services/product";

type Ctx = { params: Promise<{ code: string }> };

const guarded = guard<Ctx>({ permission: "product.view" }, async (_req, { params }, session) => {
  const { code } = await params;
  const product = await getByBarcode(decodeURIComponent(code), session);
  return ok({ product });
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return guarded(req, ctx);
}
