// GET /api/reports/stock — ADMIN+; OWNER mendapat costValue/stockValue.

import { NextRequest } from "next/server";
import { ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { stockReport } from "@/lib/services/report";

const guardedGet = guard({ permission: "report.sales" }, async (_req, _ctx, session) => {
  return ok(await stockReport(session));
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
