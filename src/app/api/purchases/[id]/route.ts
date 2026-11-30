// GET /api/purchases/:id — ADMIN+; nilai beli hanya OWNER lewat toPurchaseDto.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { getPurchase } from "@/lib/services/purchase";

type Ctx = { params: Promise<{ id: string }> };

const guarded = guard<Ctx>({ permission: "stock.in" }, async (_req, { params }, session) => {
  const { id } = await params;
  return ok({ purchase: await getPurchase(id, session) });
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return guarded(req, ctx);
}
