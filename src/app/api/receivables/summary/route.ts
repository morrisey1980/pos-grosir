// GET /api/receivables/summary?asOf= — ringkasan; KASIR 403.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { receivableSummaryQuerySchema, validateQuery } from "@/lib/api/validate";
import { receivableSummary } from "@/lib/services/receivable";

const guardedGet = guard({ permission: "receivable.view" }, async (req, _ctx, session) => {
  const query = validateQuery(req, receivableSummaryQuerySchema);
  return ok(await receivableSummary(session, query.asOf));
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
