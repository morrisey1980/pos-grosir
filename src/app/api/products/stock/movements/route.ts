// GET /api/products/stock/movements — kartu stok (ADMIN+, §3.8).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { stockMovementsQuerySchema, validateQuery } from "@/lib/api/validate";
import { movements } from "@/lib/services/stock";

// `stock.in` dipakai sebagai penanda ADMIN+ (KASIR tidak memilikinya);
// `stock.view` juga dimiliki KASIR sehingga tidak cukup untuk endpoint ini.
const guardedGet = guard({ permission: "stock.in" }, async (req, _ctx, _session) => {
  const query = validateQuery(req, stockMovementsQuerySchema);
  const result = await movements(query);
  return ok({ items: result.items }, {
    page: result.page,
    pageSize: result.pageSize,
    total: result.total,
  });
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
