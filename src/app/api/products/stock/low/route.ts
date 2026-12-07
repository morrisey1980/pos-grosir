// GET /api/products/stock/low — stok di bawah minimum (semua pemegang stock.view, §3.8).

import { NextRequest } from "next/server";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import { lowStock } from "@/lib/services/stock";

const guardedGet = guard({ permission: "stock.view" }, async () => {
  return ok({ items: await lowStock() });
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
