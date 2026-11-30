// /api/receivables/:id/payments — riwayat bayar (ADMIN+) + terima bayar (ADMIN+).
// `:id` = saleId. KASIR ditolak 403 oleh guard di kedua method.

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { created, ok } from "@/lib/api/response";
import { paymentsQuerySchema, paymentSchema, validate, validateQuery } from "@/lib/api/validate";
import { paymentHistory, receivePayment } from "@/lib/services/receivable";

type Ctx = { params: Promise<{ id: string }> };

const read = guard<Ctx>({ permission: "receivable.view" }, async (req, { params }, session) => {
  const { id } = await params;
  const query = validateQuery(req, paymentsQuerySchema);
  const result = await paymentHistory({ ...query, saleId: id }, session);
  return ok(
    { items: result.items },
    { page: result.page, pageSize: result.pageSize, total: result.total }
  );
});

const write = guard<Ctx>({ permission: "receivable.receive" }, async (req, { params }, session) => {
  const { id } = await params;
  const body = await validate(req, paymentSchema);
  return created(await receivePayment({ saleId: id, input: body, session }));
});

export async function GET(req: NextRequest, ctx: Ctx) {
  return read(req, ctx);
}

export async function POST(req: NextRequest, ctx: Ctx) {
  return write(req, ctx);
}
