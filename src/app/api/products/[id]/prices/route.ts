// /api/products/:id/prices — GET ALL, PUT ADMIN+ (§3.3).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import {
  priceLookupQuerySchema,
  priceTiersSchema,
  validate,
  validateQuery,
} from "@/lib/api/validate";
import { getPrices, replacePrices } from "@/lib/services/product";

type Ctx = { params: Promise<{ id: string }> };

const read = guard<Ctx>({ permission: "product.view" }, async (req, { params }, session) => {
  const { id } = await params;
  const query = validateQuery(req, priceLookupQuerySchema);
  const result = await getPrices(id, session);

  let matched = result.priceTiers;
  if (query.unitCode) {
    const code = query.unitCode.toUpperCase();
    matched = matched.filter((t) => t.unitCode.toUpperCase() === code);
  }
  if (query.qty !== undefined) {
    matched = matched.filter((t) => query.qty! >= t.minQty);
  }
  return ok({ ...result, matched });
});

const write = guard<Ctx>({ permission: "price.edit" }, async (req, { params }, session) => {
  const { id } = await params;
  const body = await validate(req, priceTiersSchema);
  return ok(await replacePrices({ productId: id, ...body, session }));
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return read(req, ctx);
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  return write(req, ctx);
}
