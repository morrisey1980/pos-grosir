// POST /api/users/:id/reset-password — OWNER only (§3.10).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { resetPasswordSchema, validate } from "@/lib/api/validate";
import { resetPassword } from "@/lib/services/user";

type Ctx = { params: Promise<{ id: string }> };

const guarded = guard<Ctx>({ permission: "user.manage" }, async (req, { params }, session) => {
  const { id } = await params;
  const body = await validate(req, resetPasswordSchema);
  return ok({ user: await resetPassword(id, body.password, session) });
});

export async function POST(req: NextRequest, ctx: Ctx) {
  return guarded(req, ctx);
}
