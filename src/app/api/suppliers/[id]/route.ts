// /api/suppliers/:id — GET ALL, PATCH/DELETE ADMIN+ (soft-delete).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { supplierUpdateSchema, validate } from "@/lib/api/validate";
import { deleteSupplier, getSupplier, updateSupplier } from "@/lib/services/supplier";

type Ctx = { params: Promise<{ id: string }> };

const read = guard<Ctx>({ permission: "product.view" }, async (_req, { params }) => {
  const { id } = await params;
  return ok({ supplier: await getSupplier(id) });
});

const write = guard<Ctx>({ permission: "product.edit" }, async (req, { params }) => {
  const { id } = await params;
  if (req.method === "DELETE") return ok({ supplier: await deleteSupplier(id) });
  return ok({ supplier: await updateSupplier(id, await validate(req, supplierUpdateSchema)) });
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
