// /api/units — GET ALL, POST ADMIN+ (§3.3).

import { NextRequest } from "next/server";
import { created, ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { unitCreateSchema, validate } from "@/lib/api/validate";
import { createUnit, listUnits } from "@/lib/services/unit";

const guardedGet = guard({ permission: "product.view" }, async () => {
  return ok(await listUnits());
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const guardedPost = guard({ permission: "product.create" }, async (req, _ctx, session) => {
  const body = await validate(req, unitCreateSchema);
  return created(await createUnit({ ...body, session }));
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
