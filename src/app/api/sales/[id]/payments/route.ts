// POST /api/sales/:id/payments — ADMIN+; terima pembayaran piutang (kind RECEIPT).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { created } from "@/lib/api/response";
import { paymentSchema, validate } from "@/lib/api/validate";
import { addPayment } from "@/lib/services/sale";

const guarded = guard<{ params: Promise<{ id: string }> }>(
  { permission: "receivable.receive" },
  async (req, { params }, session) => {
    const { id } = await params;
    const body = await validate(req, paymentSchema);
    return created(await addPayment({ saleId: id, input: body, session }));
  }
);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return guarded(req, { params });
}
