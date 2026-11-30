// POST /api/auth/logout — ALL (butuh session valid).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { clearSessionCookie, tokenFromRequest } from "@/lib/auth/session";
import { logout } from "@/lib/services/auth";

const guardedPost = guard({}, async (req, _ctx, session) => {
  const token = await tokenFromRequest(req);
  const result = await logout({ token, session });
  const res = ok(result);
  clearSessionCookie(res);
  return res;
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
