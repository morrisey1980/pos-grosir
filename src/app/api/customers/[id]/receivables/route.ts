// GET /api/customers/:id/receivables — ringkasan tagihan (ADMIN+, §3.4).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { customerReceivable } from "@/lib/services/receivable";

type Ctx = { params: Promise<{ id: string }> };

const guarded = guard<Ctx>({ permission: "receivable.view" }, async (_req, { params }, session) => {
  const { id } = await params;
  return ok({ receivable: await customerReceivable(id, session) });
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return guarded(req, ctx);
}
