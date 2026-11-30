// /api/customers/:id — GET ALL, PATCH/DELETE ADMIN+ (soft-delete).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { customerUpdateSchema, validate } from "@/lib/api/validate";
import { deleteCustomer, getCustomer, updateCustomer } from "@/lib/services/customer";

type Ctx = { params: Promise<{ id: string }> };

const read = guard<Ctx>({ permission: "customer.view.transaction" }, async (_req, { params }, session) => {
  const { id } = await params;
  return ok({ customer: await getCustomer(id, session) });
});

const write = guard<Ctx>({ permission: "customer.edit" }, async (req, { params }, session) => {
  const { id } = await params;
  if (req.method === "DELETE") return ok({ customer: await deleteCustomer(id) });
  const body = await validate(req, customerUpdateSchema);
  await updateCustomer(id, body);
  return ok({ customer: await getCustomer(id, session) });
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return read(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  return write(req, ctx);
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  return write(req, ctx);
}
