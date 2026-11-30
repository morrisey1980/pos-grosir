// GET /api/sync/status?batchId= — hasil batch untuk resume tab (§5.4).
// Kasir hanya boleh melihat batch miliknya (dicek di service syncStatus).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { syncStatusQuerySchema, validateQuery } from "@/lib/api/validate";
import { syncStatus } from "@/lib/services/sync";

const guardedGet = guard({ permission: "product.view" }, async (req, _ctx, session) => {
  const query = validateQuery(req, syncStatusQuerySchema);
  return ok(await syncStatus(query.batchId, session));
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
