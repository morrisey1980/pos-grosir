// POST /api/products/stock/adjust — opname/penyesuaian (ADMIN+, §3.8).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { created } from "@/lib/api/response";
import { stockAdjustmentSchema, validate } from "@/lib/api/validate";
import { adjustStock } from "@/lib/services/stock";

const guardedPost = guard({ permission: "stock.adjust" }, async (req, _ctx, session) => {
  const body = await validate(req, stockAdjustmentSchema);
  return created(await adjustStock({ ...body, session }));
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
