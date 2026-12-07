// lib/api/guard.ts — handler wrapper: session (lapis 2) → permission → error envelope.
// Setiap route WAJIB lewat guard() (default deny, R3) — kecuali /api/auth/login.

import { NextRequest, NextResponse } from "next/server";
import { has, type Permission } from "@/lib/permissions";
import { resolveSession, tokenFromRequest, type SessionUser } from "@/lib/auth/session";
import { AppError, isAppError } from "./errors";
import { fail } from "./response";
import { audit } from "@/lib/services/audit";
import { getMaintenanceState } from "@/lib/services/maintenance";

/** Path yang tetap boleh diakses saat maintenance aktif (agar bisa dimatikan). */
const MAINTENANCE_ALLOWLIST = [
  "/api/auth/me",
  "/api/auth/logout",
  "/api/maintenance",
  "/api/health",
];

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const stripBasePath = (pathname: string): string => {
  if (!BASE_PATH) return pathname;
  if (pathname === BASE_PATH || pathname.startsWith(BASE_PATH + "/")) {
    return pathname.slice(BASE_PATH.length) || "/";
  }
  return pathname;
};

const inMaintenanceAllowlist = (pathname: string): boolean => {
  const routePath = stripBasePath(pathname);
  return MAINTENANCE_ALLOWLIST.some(
    (p) => routePath === p || routePath.startsWith(p + "/")
  );
};

export interface GuardOptions {
  /**
   * Permission yang dibutuhkan (any-of bila array).
   * undefined = cukup session valid (login saja).
   */
  permission?: Permission | Permission[];
}

export type RouteCtx = { params?: Promise<Record<string, string | string[]>> } | undefined;

export type Handler<C = RouteCtx> = (
  req: NextRequest,
  ctx: C,
  session: SessionUser
) => Promise<NextResponse> | NextResponse;

function clientMeta(req: NextRequest): { ip?: string; userAgent?: string } {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    undefined;
  const userAgent = req.headers.get("user-agent") ?? undefined;
  return { ip, userAgent };
}

/**
 * Bungkus route handler dengan:
 *  1. resolve session dari tabel Session (401 bila invalid/kedaluwarsa)
 *  2. cek permission → 403 PERMISSION_DENIED + AuditLog ACCESS_DENIED
 *  3. tangani AppError/Zod → envelope error seragam (§3.1)
 */
export function guard<C = RouteCtx>(opts: GuardOptions, handler: Handler<C>) {
  return async (req: NextRequest, ctx?: C): Promise<NextResponse> => {
    let session: SessionUser | null = null;
    try {
      const token = await tokenFromRequest(req);
      // const lokal menjaga narrowing TS di dalam callback .some()/handler.
      const active = await resolveSession(token);
      session = active;
      const { ip, userAgent } = clientMeta(req);
      if (ip) active.ip = ip;
      if (userAgent) active.userAgent = userAgent;

      // Maintenance: MASTER & path allowlist tetap lanjut; lainnya 503 generik.
      const maintenance = await getMaintenanceState();
      if (maintenance.active) {
        const pathname = new URL(req.url).pathname;
        const allowed =
          active.role === "MASTER" || inMaintenanceAllowlist(pathname);
        if (!allowed) {
          // Body WAJIB generik — jangan pernah sertakan reason/detail/stack.
          const res = fail(
            "MAINTENANCE_MODE",
            "Sistem dalam pemeliharaan, coba lagi nanti"
          );
          res.headers.set("Cache-Control", "no-store");
          return res;
        }
      }

      if (opts.permission) {
        const needed = Array.isArray(opts.permission) ? opts.permission : [opts.permission];
        const allowed = needed.some((p) => has(active.role, p));
        if (!allowed) {
          await audit({
            actor: active,
            action: "ACCESS_DENIED",
            entityType: "System",
            detail: {
              path: new URL(req.url).pathname,
              required: needed,
              role: session.role,
            },
            ip,
            userAgent,
          });
          return fail("PERMISSION_DENIED", "Anda tidak memiliki akses untuk operasi ini");
        }
      }

      return await handler(req, ctx as C, active);
    } catch (e) {
      if (isAppError(e)) {
        return fail(e.code, e.message, { fields: e.fields, status: e.status });
      }
      // ZodError yang lolos tanpa validate() (jarang)
      if (e && typeof e === "object" && (e as { name?: string }).name === "ZodError") {
        return fail("VALIDATION_ERROR", "Data tidak valid");
      }
      console.error("[api] unhandled error:", e);
      // MASTER melihat pesan error asli untuk diagnosis; role lain generik.
      if (session?.role === "MASTER") {
        return fail("INTERNAL", e instanceof Error ? e.message : String(e));
      }
      return fail("INTERNAL", "Terjadi kesalahan pada server");
    }
  };
}

/** Ambil param dinamis dari ctx (aman bila ctx undefined / params bukan promise). */
export async function getParam(
  ctx: RouteCtx,
  name: string
): Promise<string | undefined> {
  try {
    const params = await (ctx as { params?: Promise<Record<string, string>> } | undefined)?.params;
    return params?.[name];
  } catch {
    return undefined;
  }
}

/**
 * Lapis 3 — scope row-level: kasir hanya boleh mengakses baris miliknya.
 * Pelanggaran → 403 SCOPE_DENIED (bukan PERMISSION_DENIED).
 */
export function assertOwnership(
  session: SessionUser,
  ownerId: string,
  what = "data"
): void {
  if (session.role === "KASIR" && ownerId !== session.userId) {
    throw new AppError("SCOPE_DENIED", `Anda hanya dapat mengakses ${what} milik sendiri`);
  }
}
