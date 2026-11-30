// POST /api/purchases/:id/receive — terima barang, stok masuk final (ADMIN+).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { receivePurchase } from "@/lib/services/purchase";

type Ctx = { params: Promise<{ id: string }> };

const guarded = guard<Ctx>({ permission: "stock.in" }, async (_req, { params }, session) => {
  const { id } = await params;
  return ok({ purchase: await receivePurchase(id, session) });
});

export async function POST(req: NextRequest, ctx: Ctx) {
  return guarded(req, ctx);
}
