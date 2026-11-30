// tests/security/scope-audit.test.ts — SCOPE-01 + kontrak GET /api/settings.
// Integration test memakai DB SQLite test & session sungguhan (helper signIn).
// Audit dibersihkan tests/setup.ts; cleanup lokal hanya untuk baris SyncBatch uji.

import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { GET as getSettings } from "@/app/api/settings/route";
import { GET as getSyncStatus } from "@/app/api/sync/status/route";
import { auditDetailData } from "@/lib/services/audit";
import { db } from "@/lib/services/db";
import { SETTING_KEYS } from "@/lib/services/settings";
import type { Role } from "@/lib/permissions";
import { json, request, signIn } from "../helpers/api";
import { realSession } from "../helpers/db";

const createdBatchIds: string[] = [];

afterEach(async () => {
  const ids = createdBatchIds.splice(0);
  if (ids.length) {
    await db.syncBatch.deleteMany({ where: { batchId: { in: ids } } });
  }
});

/** Batch COMPLETED milik role lain — sengaja dibuat langsung tanpa sale. */
async function batchOwnedBy(ownerRole: Role): Promise<{ batchId: string; ownerId: string }> {
  const owner = await realSession(ownerRole);
  const batchId = `scope-audit-${randomUUID()}`;
  createdBatchIds.push(batchId);
  await db.syncBatch.create({
    data: {
      batchId,
      actorId: owner.userId,
      status: "COMPLETED",
      serverReceivedAt: new Date(),
      results: [],
    },
  });
  return { batchId, ownerId: owner.userId };
}

function statusPath(batchId: string): string {
  return `/api/sync/status?batchId=${encodeURIComponent(batchId)}`;
}

describe("SCOPE-01 — batas actor sync/status", () => {
  it("KASIR ditolak SCOPE_DENIED tanpa menulis SYNC_STATUS_VIEWED", async () => {
    const batch = await batchOwnedBy("OWNER");
    const kasir = await signIn("KASIR");

    const res = await getSyncStatus(
      request("GET", statusPath(batch.batchId), { cookie: kasir.cookie })
    );

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: { code: "SCOPE_DENIED" },
    });
    const audits = await db.auditLog.findMany({
      where: { action: "SYNC_STATUS_VIEWED" },
    });
    expect(audits).toHaveLength(0);
  });

  it.each(["OWNER", "ADMIN"] as const)(
    "%s diizinkan lintas-actor dan menulis tepat satu SYNC_STATUS_VIEWED",
    async (viewerRole) => {
      const batch = await batchOwnedBy("KASIR");
      const viewer = await signIn(viewerRole);

      const res = await getSyncStatus(
        request("GET", statusPath(batch.batchId), { cookie: viewer.cookie })
      );

      expect(res.status).toBe(200);
      const body = await json<{ batchId: string; status: string }>(res);
      expect(body.ok).toBe(true);
      expect(body.data).toMatchObject({ batchId: batch.batchId, status: "COMPLETED" });

      const audits = await db.auditLog.findMany({
        where: { action: "SYNC_STATUS_VIEWED" },
      });
      expect(audits).toHaveLength(1);
      const row = audits[0]!;
      expect(row).toMatchObject({
        actorId: viewer.session.userId,
        entityType: "SyncBatch",
        entityId: batch.batchId,
      });
      const detail = auditDetailData(row.detail);
      expect(detail).not.toBeNull();
      expect(JSON.parse(detail!)).toEqual({
        viewerRole,
        batchOwnerId: batch.ownerId,
      });
    }
  );
});

describe("Kontrak GET /api/settings — tanpa secret", () => {
  it("tetap menolak request tanpa sesi (401 UNAUTHENTICATED)", async () => {
    const res = await getSettings(request("GET", "/api/settings"));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
  });

  it("hanya mengembalikan key whitelist dan tidak membocorkan kredensial", async () => {
    const { cookie } = await signIn("KASIR");
    const res = await getSettings(request("GET", "/api/settings", { cookie }));
    expect(res.status).toBe(200);

    const body = await json<{
      items: { key: string; value: string; updatedAt: string | null }[];
      values: Record<string, string>;
    }>(res);
    expect(body.ok).toBe(true);
    const returnedKeys = body.data!.items.map((item) => item.key).sort();
    expect(returnedKeys).toEqual([...SETTING_KEYS].sort());
    expect(Object.keys(body.data!.values).sort()).toEqual([...SETTING_KEYS].sort());

    const serialized = JSON.stringify(body).toLowerCase();
    for (const needle of [
      "session_secret",
      "audit_secret",
      "backup_age_identity_file",
      "passwordhash",
      "password",
      "token",
      "secret",
    ]) {
      expect(serialized).not.toContain(needle);
    }
  });
});
