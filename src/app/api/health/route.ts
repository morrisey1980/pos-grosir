// /api/health — PUBLIK (tanpa guard/sesi). Dipakai healthcheck & status maintenance.

import { NextResponse } from "next/server";
import { getMaintenanceState } from "@/lib/services/maintenance";

export const dynamic = "force-dynamic";

export async function GET() {
  const state = await getMaintenanceState();
  return NextResponse.json(
    { ok: true, status: "ok", maintenance: state.active },
    { headers: { "Cache-Control": "no-store" } }
  );
}
