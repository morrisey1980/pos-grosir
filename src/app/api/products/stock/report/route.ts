// GET /api/products/stock/report — ALL; costValue/stockValue hanya OWNER (§3.8).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { stockReport } from "@/lib/services/stock";

const guardedGet = guard({ permission: "stock.view" }, async (_req, _ctx, session) => {
  return ok(await stockReport(session));
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
