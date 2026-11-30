#!/usr/bin/env -S npx tsx
/**
 * Verifikasi rantai audit (AUDIT-01): HMAC tiap baris tersegel + prevHash.
 * Baris legacy (JSON polos) dihitung tetapi tidak menggagalkan verifikasi.
 * Tidak mencetak detail audit maupun AUDIT_SECRET.
 */
import { GENESIS_HASH, verifyAuditRow } from "@/lib/services/audit";
import { db } from "@/lib/services/db";
import { getEnv } from "./lib/backup-config";

const PAGE_SIZE = 500;

async function main(): Promise<void> {
  const secret = getEnv("AUDIT_SECRET");
  if (!secret) {
    process.stderr.write(
      "[audit:verify] AUDIT_SECRET belum disetel; verifikasi dibatalkan.\n"
    );
    process.exitCode = 1;
    return;
  }

  let sealed = 0;
  let legacy = 0;
  let tampered = 0;
  let expectedPrev = GENESIS_HASH;
  let offset = 0;

  for (;;) {
    const rows = await db.auditLog.findMany({
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: offset,
      take: PAGE_SIZE,
      select: {
        id: true,
        actorId: true,
        action: true,
        entityType: true,
        entityId: true,
        createdAt: true,
        detail: true,
      },
    });
    if (rows.length === 0) break;

    for (const row of rows) {
      const result = verifyAuditRow(
        { ...row, createdAt: row.createdAt.toISOString() },
        secret,
        expectedPrev
      );
      if (result.kind === "legacy") {
        legacy += 1;
      } else if (result.kind === "invalid") {
        tampered += 1;
        process.stderr.write(
          `[audit:verify] TAMPER row=${row.id} action=${row.action} reason=${result.reason}\n`
        );
      } else {
        sealed += 1;
        expectedPrev = result.hash;
      }
    }

    offset += rows.length;
    if (rows.length < PAGE_SIZE) break;
  }

  process.stdout.write(
    `[audit:verify] sealed=${sealed} legacy=${legacy} tampered=${tampered}\n`
  );
  if (tampered > 0) {
    process.stderr.write("[audit:verify] FAIL rantai audit tidak valid.\n");
    process.exitCode = 1;
  } else {
    process.stdout.write("[audit:verify] OK rantai audit valid.\n");
  }
}

main().catch((error: unknown) => {
  const secret = getEnv("AUDIT_SECRET");
  const raw = error instanceof Error ? error.message : "error tak dikenal";
  const message = secret ? raw.replaceAll(secret, "[REDACTED]") : raw;
  process.stderr.write(`[audit:verify] FAIL: ${message}\n`);
  process.exitCode = 1;
});
