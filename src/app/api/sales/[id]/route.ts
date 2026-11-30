// GET /api/sales/:id — detail; KASIR hanya transaksinya sendiri.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { getSale } from "@/lib/services/sale";

const guarded = guard<{ params: Promise<{ id: string }> }>(
  { permission: ["sale.view", "sale.view.self"] },
  async (_req, { params }, session) => {
    const { id } = await params;
    return ok(await getSale(id, session));
  }
);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return guarded(req, { params });
}
