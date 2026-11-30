// POST /api/sales/:id/print-count — naikkan counter cetak ulang (watermark).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { incrementPrintCount } from "@/lib/services/sale";

const guarded = guard<{ params: Promise<{ id: string }> }>(
  { permission: ["sale.view", "sale.view.self"] },
  async (_req, { params }, session) => {
    const { id } = await params;
    return ok(await incrementPrintCount(id, session));
  }
);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return guarded(req, { params });
}

/** Alias untuk kontrak PATCH di §3.6. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return POST(req, ctx);
}
