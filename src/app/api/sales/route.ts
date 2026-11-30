// /api/sales — GET list (scope Kasir) + POST create (idempoten via id).

import { NextRequest } from "next/server";
import {
  created,
  ok,
} from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { saleCreateSchema, salesQuerySchema, validate, validateQuery } from "@/lib/api/validate";
import { createSale, listSales } from "@/lib/services/sale";

const guardedGet = guard(
  { permission: ["sale.view", "sale.view.self"] },
  async (req, _ctx, session) => {
    const query = validateQuery(req, salesQuerySchema);
    const result = await listSales(query, session);
    return ok(
      { items: result.items },
      { page: result.page, pageSize: result.pageSize, total: result.total }
    );
  }
);

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const guardedPost = guard({ permission: "sale.create" }, async (req, _ctx, session) => {
  const body = await validate(req, saleCreateSchema);
  return created(await createSale(body, session));
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
