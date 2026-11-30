// /api/customers/:id/prices — GET ALL, PUT ADMIN+ (harga khusus, §3.4).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { customerPricesSchema, validate } from "@/lib/api/validate";
import { getCustomerPrices, replaceCustomerPrices } from "@/lib/services/customer";

type Ctx = { params: Promise<{ id: string }> };

const read = guard<Ctx>({ permission: "customer.view.transaction" }, async (_req, { params }) => {
  const { id } = await params;
  return ok(await getCustomerPrices(id));
});

const write = guard<Ctx>({ permission: "price.edit" }, async (req, { params }, session) => {
  const { id } = await params;
  const body = await validate(req, customerPricesSchema);
  return ok(await replaceCustomerPrices({ customerId: id, ...body, session }));
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return read(req, ctx);
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  return write(req, ctx);
}
