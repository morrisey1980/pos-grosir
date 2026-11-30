// /api/users — GET list + POST buat user (OWNER only, §3.10).

import { NextRequest } from "next/server";
import { created, ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { userCreateSchema, validate } from "@/lib/api/validate";
import { createUser, listUsers } from "@/lib/services/user";

const guardedGet = guard({ permission: "user.manage" }, async (_req, _ctx, session) => {
  return ok(await listUsers(session));
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const guardedPost = guard({ permission: "user.manage" }, async (req, _ctx, session) => {
  return created({ user: await createUser(await validate(req, userCreateSchema), session) });
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
