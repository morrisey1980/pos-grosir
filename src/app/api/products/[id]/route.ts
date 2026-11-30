// /api/products/:id — GET ALL, PATCH/DELETE ADMIN+ (soft-delete).
// Guard terpisah: jangan pakai any-of product.view|product.edit (KASIR punya view).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { productUpdateSchema, validate } from "@/lib/api/validate";
import { deleteProduct, getProduct, updateProduct } from "@/lib/services/product";

type Ctx = { params: Promise<{ id: string }> };

const read = guard<Ctx>({ permission: "product.view" }, async (_req, { params }, session) => {
  const { id } = await params;
  return ok({ product: await getProduct(id, session) });
});

const write = guard<Ctx>({ permission: "product.edit" }, async (req, { params }, session) => {
  const { id } = await params;
  if (req.method === "DELETE") return ok({ product: await deleteProduct(id) });
  const body = await validate(req, productUpdateSchema);
  return ok({ product: await updateProduct(id, body, session) });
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
