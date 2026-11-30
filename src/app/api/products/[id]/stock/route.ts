// GET /api/products/:id/stock — ringkasan stok satu produk (role-based).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { getProductStock } from "@/lib/services/product";

type Ctx = { params: Promise<{ id: string }> };

const guarded = guard<Ctx>({ permission: "stock.view" }, async (_req, { params }, session) => {
  const { id } = await params;
  return ok({ stock: await getProductStock(id, session) });
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return guarded(req, ctx);
}
