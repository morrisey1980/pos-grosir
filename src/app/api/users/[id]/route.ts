// /api/users/:id — GET detail + PATCH (role/aktif) (OWNER only, §3.10).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { userUpdateSchema, validate } from "@/lib/api/validate";
import { getUser, updateUser } from "@/lib/services/user";

type Ctx = { params: Promise<{ id: string }> };

const read = guard<Ctx>({ permission: "user.manage" }, async (_req, { params }, session) => {
  const { id } = await params;
  return ok({ user: await getUser(id, session) });
});

const write = guard<Ctx>({ permission: "user.manage" }, async (req, { params }, session) => {
  const { id } = await params;
  const body = await validate(req, userUpdateSchema);
  return ok({ user: await updateUser(id, body, session) });
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return read(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  return write(req, ctx);
}
