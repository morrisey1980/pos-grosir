// /api/products — GET list (ALL, proyeksi per role) + POST create (ADMIN+).
// Frontend memakai `?search=`, kontrak lama `?q=` — keduanya diterima.

import { NextRequest } from "next/server";
import { created, ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import {
  productCreateSchema,
  productsQuerySchema,
  validate,
  validateQuery,
} from "@/lib/api/validate";
import { createProduct, listProducts } from "@/lib/services/product";

const guardedGet = guard({ permission: "product.view" }, async (req, _ctx, session) => {
  const query = validateQuery(req, productsQuerySchema);
  const result = await listProducts(
    {
      q: query.search ?? query.q,
      page: query.page,
      pageSize: query.pageSize,
      includeInactive: query.includeInactive === "true",
    },
    session
  );
  return ok({ items: result.items }, {
    page: result.page,
    pageSize: result.pageSize,
    total: result.total,
  });
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const guardedPost = guard({ permission: "product.create" }, async (req, _ctx, session) => {
  const body = await validate(req, productCreateSchema);
  const product = await createProduct(body, session);
  return created({ product });
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
