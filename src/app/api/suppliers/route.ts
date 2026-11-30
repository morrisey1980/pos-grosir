// /api/suppliers — GET ALL, POST ADMIN+ (§3.5).

import { NextRequest } from "next/server";
import { created, ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import {
  supplierCreateSchema,
  supplierQuerySchema,
  validate,
  validateQuery,
} from "@/lib/api/validate";
import { createSupplier, listSuppliers } from "@/lib/services/supplier";

const guardedGet = guard({ permission: "product.view" }, async (req, _ctx) => {
  const query = validateQuery(req, supplierQuerySchema);
  const result = await listSuppliers({
    q: query.search ?? query.q,
    page: query.page,
    pageSize: query.pageSize,
  });
  return ok(
    { items: result.items },
    { page: result.page, pageSize: result.pageSize, total: result.total }
  );
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const guardedPost = guard({ permission: "product.create" }, async (req, _ctx) => {
  return created({ supplier: await createSupplier(await validate(req, supplierCreateSchema)) });
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
