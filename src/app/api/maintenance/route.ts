// /api/maintenance — GET semua sesi (status), PATCH permission maintenance.manage.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { maintenanceToggleSchema, validate } from "@/lib/api/validate";
import { getMaintenanceStatus, setMaintenance } from "@/lib/services/maintenance";

const guardedGet = guard({}, async (_req, _ctx, session) =>
  ok(await getMaintenanceStatus(session))
);

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const guardedPatch = guard({ permission: "maintenance.manage" }, async (req, _ctx, session) => {
  const body = await validate(req, maintenanceToggleSchema);
  return ok(await setMaintenance(body, session));
});

export async function PATCH(req: NextRequest) {
  return guardedPatch(req);
}
