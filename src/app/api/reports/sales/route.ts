// GET /api/reports/sales — ADMIN+ / KASIR scoped (shift sendiri, max 1 hari).

import { NextRequest } from "next/server";
import { ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { reportsSalesQuerySchema, validateQuery } from "@/lib/api/validate";
import { salesReport } from "@/lib/services/report";

const guardedGet = guard(
  { permission: ["report.sales", "report.sales.self"] },
  async (req, _ctx, session) => {
    const query = validateQuery(req, reportsSalesQuerySchema);
    return ok(await salesReport(query, session));
  }
);

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
