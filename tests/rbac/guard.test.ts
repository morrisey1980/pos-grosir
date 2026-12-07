// tests/rbac/guard.test.ts — lapis 2: session → permission → envelope error.
// Session & audit di-mock: tidak ada DB yang dipakai di file ini.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  resolveSession: vi.fn(),
  tokenFromRequest: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  resolveSession: mocks.resolveSession,
  tokenFromRequest: mocks.tokenFromRequest,
}));
vi.mock("@/lib/services/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/services/maintenance", () => ({
  getMaintenanceState: vi.fn(async () => ({ active: false })),
}));

import { AppError } from "@/lib/api/errors";
import { guard } from "@/lib/api/guard";
import { ok } from "@/lib/api/response";
import type { SessionUser } from "@/lib/auth/session";
import type { Role } from "@/lib/permissions";

function session(role: Role): SessionUser {
  return {
    sessionId: `sid-${role}`,
    userId: `user-${role}`,
    username: role.toLowerCase(),
    name: role,
    role,
    mustChangePassword: false,
    shiftStartedAt: new Date("2026-11-29T00:00:00.000Z"),
  };
}

const TOKEN: Record<Role, string> = {
  OWNER: "owner-token",
  ADMIN: "admin-token",
  KASIR: "kasir-token",
  MASTER: "master-token",
};

const req = (path = "/api/probe") => new NextRequest(`http://localhost${path}`);

const handler = vi.fn(async (_req: NextRequest, _ctx: unknown, s: SessionUser) =>
  ok({ role: s.role, userId: s.userId })
);

beforeEach(() => {
  handler.mockClear();
  mocks.audit.mockReset().mockResolvedValue(undefined);
  mocks.tokenFromRequest.mockReset().mockResolvedValue(TOKEN.KASIR);
  mocks.resolveSession.mockReset().mockImplementation(async (token: string | null) => {
    if (!token) throw new AppError("UNAUTHENTICATED", "Silakan login terlebih dahulu");
    const role = (Object.keys(TOKEN) as Role[]).find((r) => TOKEN[r] === token);
    if (!role) throw new AppError("SESSION_EXPIRED", "Sesi berakhir");
    return session(role);
  });
});

describe("guard — autentikasi", () => {
  it("menolak tanpa session (401 UNAUTHENTICATED)", async () => {
    mocks.tokenFromRequest.mockResolvedValue(null);
    const res = await guard({}, handler)(req());
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("session kedaluwarsa → 401 SESSION_EXPIRED", async () => {
    mocks.tokenFromRequest.mockResolvedValue("expired-token");
    const res = await guard({ permission: "sale.create" }, handler)(req());
    expect(res.status).toBe(401);
    expect((await res.json()).error?.code).toBe("SESSION_EXPIRED");
    expect(handler).not.toHaveBeenCalled();
  });

  it("session aktif tanpa permission → handler dipanggil", async () => {
    const res = await guard({}, handler)(req());
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ role: "KASIR" });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("guard — permission", () => {
  it("kasir ditolak untuk receivable.view (403 + audit ACCESS_DENIED)", async () => {
    const res = await guard({ permission: "receivable.view" }, handler)(req("/api/receivables"));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: { code: "PERMISSION_DENIED" },
    });
    expect(handler).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit.mock.calls[0]![0]).toMatchObject({
      action: "ACCESS_DENIED",
      entityType: "System",
      detail: { path: "/api/receivables", required: ["receivable.view"], role: "KASIR" },
    });
  });

  it.each([
    ["KASIR", "receivable.receive"],
    ["KASIR", "report.profit"],
    ["KASIR", "cost.view"],
    ["KASIR", "user.manage"],
    ["KASIR", "audit.view"],
    ["ADMIN", "cost.view"],
    ["ADMIN", "report.profit"],
    ["ADMIN", "user.manage"],
    ["ADMIN", "audit.view"],
  ] as [Role, string][])("%s tidak memiliki %s → 403", async (role, permission) => {
    mocks.tokenFromRequest.mockResolvedValue(TOKEN[role]);
    const res = await guard({ permission: permission as never }, handler)(req());
    expect(res.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ["KASIR", "sale.create"],
    ["ADMIN", "receivable.view"],
    ["ADMIN", "receivable.receive"],
    ["ADMIN", "price.edit"],
    ["OWNER", "audit.view"],
    ["OWNER", "cost.view"],
  ] as [Role, string][])("%s diizinkan untuk %s → handler dipanggil", async (role, permission) => {
    mocks.tokenFromRequest.mockResolvedValue(TOKEN[role]);
    const res = await guard({ permission: permission as never }, handler)(req());
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ role });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("array permission = any-of (kasir lolos lewat sale.view.self)", async () => {
    const res = await guard({ permission: ["sale.view", "sale.view.self"] }, handler)(req());
    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("guard — penanganan error handler", () => {
  it("AppError diterjemahkan ke envelope + statusnya", async () => {
    const failing = guard({ permission: "sale.create" }, async () => {
      throw new AppError("MOQ_VIOLATION", "Minimal pembelian 40 pcs");
    });
    const res = await failing(req());
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: { code: "MOQ_VIOLATION", message: "Minimal pembelian 40 pcs" },
    });
  });

  it("error tak dikenal → 500 INTERNAL", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = guard({}, async () => {
      throw new Error("boom");
    });
    const res = await failing(req());
    expect(res.status).toBe(500);
    expect((await res.json()).error?.code).toBe("INTERNAL");
    spy.mockRestore();
  });
});
