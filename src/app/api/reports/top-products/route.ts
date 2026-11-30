// GET /api/reports/top-products?from=&to= — ADMIN+.

import { NextRequest } from "next/server";
import { ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { rangeQuerySchema, validateQuery } from "@/lib/api/validate";
import { topProducts } from "@/lib/services/report";

const guardedGet = guard({ permission: "report.sales" }, async (req, _ctx, session) => {
  const query = validateQuery(req, rangeQuerySchema);
  return ok(await topProducts(query, session));
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
