// tests/maintenance/guard.test.ts — gerbang maintenance di guard() lewat route
// handler asli + cookie sesi asli. Seed tidak punya akun MASTER, jadi test ini
// membuat user MASTER sementara (dihapus lagi di afterAll).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as getMe } from "@/app/api/auth/me/route";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { GET as getMaintenance, PATCH as patchMaintenance } from "@/app/api/maintenance/route";
import { GET as getProducts } from "@/app/api/products/route";
import { db } from "@/lib/services/db";
import {
  invalidateMaintenanceCache,
  setMaintenance,
} from "@/lib/services/maintenance";
import { json, request, signIn } from "../helpers/api";
import { realSession } from "../helpers/db";

const MASTER_USERNAME = "master";
const REASON = "Alasan internal rahasia";
const DETAIL = "Detail teknis rahasia";

async function resetMaintenance(): Promise<void> {
  await db.systemState.deleteMany();
  invalidateMaintenanceCache();
}

/** Aktifkan maintenance sebagai OWNER (actor valid untuk FK AuditLog). */
async function activateMaintenance(): Promise<void> {
  const owner = await realSession("OWNER");
  await setMaintenance({ active: true, reason: REASON, detail: DETAIL }, owner);
}

beforeAll(async () => {
  await db.user.upsert({
    where: { username: MASTER_USERNAME },
    update: { name: "Master Uji", role: "MASTER", isActive: true },
    create: {
      username: MASTER_USERNAME,
      name: "Master Uji",
      role: "MASTER",
      passwordHash: "unused-test-master-hash",
      isActive: true,
      mustChangePassword: false,
    },
  });
});

afterAll(async () => {
  // Session ikut terhapus (onDelete Cascade).
  await db.user.deleteMany({ where: { username: MASTER_USERNAME } });
});

beforeEach(resetMaintenance);
afterEach(resetMaintenance);

describe("guard maintenance — non-MASTER diblokir", () => {
  it("KASIR GET /api/products → 503 MAINTENANCE_MODE, body generik tanpa reason/detail", async () => {
    await activateMaintenance();
    const { cookie } = await signIn("KASIR");

    const res = await getProducts(request("GET", "/api/products", { cookie }));

    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const body = await json(res);
    expect(body.ok).toBe(false);
    expect(body.error).toMatchObject({
      code: "MAINTENANCE_MODE",
      message: "Sistem dalam pemeliharaan, coba lagi nanti",
    });

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(REASON);
    expect(serialized).not.toContain(DETAIL);
    expect(body.error).not.toHaveProperty("reason");
    expect(body.error).not.toHaveProperty("detail");
    expect(body).not.toHaveProperty("data");
  });
});

describe("guard maintenance — MASTER tetap bisa bekerja", () => {
  it("MASTER GET /api/products → 200 dan tetap tanpa field modal", async () => {
    await activateMaintenance();
    const { cookie, session } = await signIn("MASTER");
    expect(session.role).toBe("MASTER");

    const res = await getProducts(request("GET", "/api/products", { cookie }));

    expect(res.status).toBe(200);
    const body = await json<{ items: Record<string, unknown>[] }>(res);
    expect(body.ok).toBe(true);
    expect(body.data!.items.length).toBeGreaterThan(0);
    for (const item of body.data!.items) {
      expect(item).not.toHaveProperty("costPrice");
      expect(item).not.toHaveProperty("lastCostPrice");
    }
  });

  it("MASTER GET /api/maintenance menerima reason/detail; non-MASTER hanya active", async () => {
    await activateMaintenance();

    const master = await signIn("MASTER");
    const masterRes = await getMaintenance(
      request("GET", "/api/maintenance", { cookie: master.cookie })
    );
    expect(masterRes.status).toBe(200);
    expect(await json(masterRes)).toMatchObject({
      ok: true,
      data: { active: true, reason: REASON, detail: DETAIL },
    });

    const kasir = await signIn("KASIR");
    const kasirRes = await getMaintenance(
      request("GET", "/api/maintenance", { cookie: kasir.cookie })
    );
    expect(kasirRes.status).toBe(200);
    expect((await json(kasirRes)).data).toEqual({ active: true });
  });
});

describe("guard maintenance — path allowlist tetap jalan", () => {
  it("KASIR tetap bisa /api/auth/me, /api/maintenance, /api/auth/logout", async () => {
    await activateMaintenance();
    const { cookie } = await signIn("KASIR");

    const meRes = await getMe(request("GET", "/api/auth/me", { cookie }));
    expect(meRes.status).toBe(200);
    expect((await json(meRes)).data).toMatchObject({
      user: { role: "KASIR" },
      maintenance: { active: true },
    });

    const maintenanceRes = await getMaintenance(
      request("GET", "/api/maintenance", { cookie })
    );
    expect(maintenanceRes.status).toBe(200);
    expect((await json(maintenanceRes)).data).toEqual({ active: true });

    const logoutRes = await postLogout(
      request("POST", "/api/auth/logout", { cookie })
    );
    expect(logoutRes.status).toBe(200);
    expect((await json(logoutRes)).data).toEqual({ loggedOut: true });
  });
});

describe("guard maintenance — pengelolaan saat aktif", () => {
  it("OWNER bisa PATCH disable saat maintenance aktif", async () => {
    await activateMaintenance();
    const owner = await signIn("OWNER");

    const res = await patchMaintenance(
      request("PATCH", "/api/maintenance", {
        cookie: owner.cookie,
        body: { active: false },
      })
    );

    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ active: false });

    const row = await db.systemState.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.maintenanceActive).toBe(false);

    // Non-MASTER bisa mengakses produk lagi setelah maintenance dimatikan.
    const kasir = await signIn("KASIR");
    const products = await getProducts(
      request("GET", "/api/products", { cookie: kasir.cookie })
    );
    expect(products.status).toBe(200);
  });

  it("ADMIN tetap ditolak PATCH maintenance (403 PERMISSION_DENIED)", async () => {
    await activateMaintenance();
    const admin = await signIn("ADMIN");

    const res = await patchMaintenance(
      request("PATCH", "/api/maintenance", {
        cookie: admin.cookie,
        body: { active: false },
      })
    );

    expect(res.status).toBe(403);
    expect((await json(res)).error?.code).toBe("PERMISSION_DENIED");

    const row = await db.systemState.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.maintenanceActive).toBe(true);
  });
});
