// GET /api/sync/master?since= — cache master untuk offline (§5.5).
// Role-based: costPrice tidak dikirim ke ADMIN/KASIR lewat toProductDto.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { syncMasterQuerySchema, validateQuery } from "@/lib/api/validate";
import { syncMaster } from "@/lib/services/sync";

const guardedGet = guard({ permission: "product.view" }, async (req, _ctx, session) => {
  const query = validateQuery(req, syncMasterQuerySchema);
  return ok(await syncMaster(query.since, session));
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
