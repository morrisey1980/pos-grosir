// GET /api/reports/profit — HANYA OWNER (§3.9). costPrice/cogs/profit tidak bocor.

import { NextRequest } from "next/server";
import { ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { profitQuerySchema, validateQuery } from "@/lib/api/validate";
import { audit } from "@/lib/services/audit";
import { profitReport } from "@/lib/services/report";

const guardedGet = guard({ permission: "report.profit" }, async (req, _ctx, session) => {
  const query = validateQuery(req, profitQuerySchema);
  const result = await profitReport(query, session);

  await audit({
    actor: session,
    action: "PROFIT_REPORT_VIEWED",
    entityType: "Report",
    detail: { report: "profit", period: query.period, from: query.from, to: query.to },
  });

  return ok({
    // Kontrak memakai `key` (bukan productId) untuk baris laporan.
    rows: result.rows.map(({ productId, ...row }) => ({ key: productId, ...row })),
    totals: result.totals,
  });
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
