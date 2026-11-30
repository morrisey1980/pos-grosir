// GET /api/auth/me — profil + permission list + shift (§3.2).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { me } from "@/lib/services/auth";

const guardedGet = guard({}, async (_req, _ctx, session) => ok(await me(session)));

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
