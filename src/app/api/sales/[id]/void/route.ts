// POST /api/sales/:id/void — ADMIN+; balik stok + AuditLog.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { validate, voidSaleSchema } from "@/lib/api/validate";
import { voidSale } from "@/lib/services/sale";

const guarded = guard<{ params: Promise<{ id: string }> }>(
  { permission: "sale.void" },
  async (req, { params }, session) => {
    const { id } = await params;
    const body = await validate(req, voidSaleSchema);
    return ok(await voidSale({ saleId: id, reason: body.reason, session }));
  }
);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return guarded(req, { params });
}
