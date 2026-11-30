// GET /api/receivables — ADMIN+; KASIR ditolak 403 oleh guard (receivable.view).

import { NextRequest } from "next/server";
import { ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { receivablesQuerySchema, validateQuery } from "@/lib/api/validate";
import { listReceivables } from "@/lib/services/receivable";

const guardedGet = guard({ permission: "receivable.view" }, async (req, _ctx, session) => {
  const query = validateQuery(req, receivablesQuerySchema);
  const result = await listReceivables(query, session);
  return ok(
    { items: result.items, summary: result.summary },
    { page: result.page, pageSize: result.pageSize, total: result.total }
  );
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
