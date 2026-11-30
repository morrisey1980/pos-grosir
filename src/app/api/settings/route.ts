// /api/settings — GET semua role, PATCH/PUT OWNER (§3.10).

import { NextRequest } from "next/server";
import { ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { settingsPatchSchema, validate } from "@/lib/api/validate";
import { getSettings, updateSettings } from "@/lib/services/settings";

const guardedGet = guard({}, async () => ok(await getSettings()));

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const update = guard({ permission: "settings.manage" }, async (req, _ctx, session) => {
  const body = await validate(req, settingsPatchSchema);
  return ok(await updateSettings(body, session));
});

export async function PATCH(req: NextRequest) {
  return update(req);
}
export async function PUT(req: NextRequest) {
  return update(req);
}
