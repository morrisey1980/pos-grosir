// GET /api/audit-logs — HANYA OWNER (permission audit.view, §3.10).

import { NextRequest } from "next/server";
import { ok } from "@/lib/api/response";
import { guard } from "@/lib/api/guard";
import { auditQuerySchema, validateQuery } from "@/lib/api/validate";
import { listAuditLogs } from "@/lib/services/audit";

const guardedGet = guard({ permission: "audit.view" }, async (req, _ctx, session) => {
  const query = validateQuery(req, auditQuerySchema);
  const result = await listAuditLogs(query, session);
  return ok(
    { items: result.items },
    { page: result.page, pageSize: result.pageSize, total: result.total }
  );
});

export async function GET(req: NextRequest) {
  return guardedGet(req);
}
