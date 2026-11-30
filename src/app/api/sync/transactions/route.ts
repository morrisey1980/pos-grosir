// POST /api/sync/transactions — batch idempoten (§5.4). Semua role bisa sync.

import { NextRequest } from "next/server";
import { ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { syncBatchSchema, validate } from "@/lib/api/validate";
import { processBatch } from "@/lib/services/sync";

const guardedPost = guard({ permission: "sale.create" }, async (req, _ctx, session) => {
  const body = await validate(req, syncBatchSchema);
  return ok(await processBatch(body, session));
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
