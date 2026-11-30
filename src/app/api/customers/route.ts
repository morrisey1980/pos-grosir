// /api/customers — GET ALL (proyeksi per role), POST ADMIN+.
// `customer.manage` tidak ada di matriks §4.1 — padanan resminya `customer.edit`.

import { NextRequest } from "next/server";
import { created, ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import {
  customerCreateSchema,
  customersQuerySchema,
  validate,
  validateQuery,
} from "@/lib/api/validate";
import { createCustomer, getCustomer, listCustomers } from "@/lib/services/customer";

const guardedGet = guard({ permission: "customer.view.transaction" }, async (req, _ctx, session) => {
  const query = validateQuery(req, customersQuerySchema);
  const result = await listCustomers(
    {
      q: query.search ?? query.q,
      page: query.page,
      pageSize: query.pageSize,
      includeInactive: query.includeInactive === "true",
    },
    session
  );
  return ok(
    { items: result.items },
    { page: result.page, pageSize: result.pageSize, total: result.total }
  );
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}

const guardedPost = guard({ permission: "customer.edit" }, async (req, _ctx, session) => {
  const body = await validate(req, customerCreateSchema);
  const id = await createCustomer(body);
  return created({ customer: await getCustomer(id, session) });
});

export async function POST(req: NextRequest) {
  return guardedPost(req);
}
