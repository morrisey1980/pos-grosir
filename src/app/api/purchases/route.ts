// /api/purchases — GET list + POST stok masuk (ADMIN+, §3.5).
// `toPurchaseDto` menyembunyikan unitCost/totalCost untuk role ≠ OWNER.

import { NextRequest } from "next/server";
import { created, ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import {
  purchaseCreateSchema,
  purchasesQuerySchema,
  validate,
  validateQuery,
} from "@/lib/api/validate";
import { createPurchase, listPurchases } from "@/lib/services/purchase";

const admin = { permission: "stock.in" } as const;

const guardedGet = guard(admin, async (req, _ctx, session) => {
  const query = validateQuery(req, purchasesQuerySchema);
  const result = await listPurchases(query, session);
  return ok(
    { items: result.items },
    { page: result.page, pageSize: result.pageSize, total: result.total }
  );
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const guardedPost = guard(admin, async (req, _ctx, session) => {
  const body = await validate(req, purchaseCreateSchema);
  return created({ purchase: await createPurchase(body, session) });
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
