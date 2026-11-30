// GET /api/receivables/:id — detail piutang; `:id` boleh customerId atau saleId.
// Dua folder dinamis sejajar ([customerId] & [saleId]) tidak dipakai di Next.js.
// guard `receivable.view` → KASIR 403.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { receivableByAnyId } from "@/lib/services/receivable";

type Ctx = { params: Promise<{ id: string }> };

const guarded = guard<Ctx>({ permission: "receivable.view" }, async (_req, { params }, session) => {
  const { id } = await params;
  return ok(await receivableByAnyId(id, session));
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return guarded(req, ctx);
}
