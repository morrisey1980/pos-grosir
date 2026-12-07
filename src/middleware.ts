// src/middleware.ts — Lapis 1 (kasar, tanpa DB, §4.2).
// Cek: cookie sid ada + HMAC valid + belum kedaluwarsa.
// Enforcement PENUH (role, scope) ada di guard() lapis 2.

import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_NAME, verifySessionCookie } from "@/lib/auth/token";
import { isAllowedOrigin } from "@/lib/api/origin";

// Base path saat deploy di subpath (mis. /demo-vibeumkm-grosir). Kosong di dev.
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const PUBLIC = ["/login", "/api/auth/login", "/api/health"];
const MUTATION_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

// rute halaman yang butuh login (kasar; peran penuh di requireSession halaman)
const PROTECTED_PAGES = [
  "/kasir",
  "/transaksi",
  "/piutang",
  "/produk",
  "/pelanggan",
  "/supplier",
  "/stok",
  "/laporan",
  "/pengguna",
  "/pengaturan",
  "/audit",
  "/cetak",
];

/** Buang BASE_PATH agar pemeriksaan rute tetap memakai path logis aplikasi. */
function stripBasePath(pathname: string): string {
  if (!BASE_PATH) return pathname;
  // Wajib batas segmen: /base dan /base/... saja, bukan /baseX (prefix-sibling).
  if (pathname === BASE_PATH || pathname.startsWith(BASE_PATH + "/")) {
    return pathname.slice(BASE_PATH.length) || "/";
  }
  return pathname;
}

/**
 * AUTH-02 — cek origin untuk mutasi, dijalankan SEBELUM sesi/HMAC dan sebelum
 * pengecualian rute publik. Origin absen sengaja diizinkan (klien non-browser /
 * tablet LAN lama); cross-site tetap ditolak walau Origin tidak dikirim.
 */
function blockedByOrigin(req: NextRequest): boolean {
  if (!MUTATION_METHODS.has(req.method.toUpperCase())) return false;

  const site = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (site === "cross-site") return true;

  const origin = req.headers.get("origin");
  if (!origin || !origin.trim()) return false;

  // Allowlist kanonik mengalahkan origin turunan request bila dikonfigurasi.
  return !isAllowedOrigin(req, origin);
}

function csrfDenied(): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: "CSRF_ORIGIN_MISMATCH",
        message: "Origin tidak diizinkan untuk operasi ini",
      },
    },
    { status: 403 }
  );
}

export default async function middleware(req: NextRequest): Promise<NextResponse> {
  if (blockedByOrigin(req)) return csrfDenied();

  const routePath = stripBasePath(req.nextUrl.pathname);

  if (PUBLIC.some((p) => routePath === p || routePath.startsWith(p + "/"))) {
    return NextResponse.next();
  }

  const token = await verifySessionCookie(req.cookies.get(COOKIE_NAME)?.value);
  const authed = token !== null;

  if (routePath.startsWith("/api")) {
    // API: kasar saja — 401 bila cookie tidak sah. Login publik sudah ditangani PUBLIC.
    if (!authed) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: "UNAUTHENTICATED", message: "Sesi berakhir, silakan login ulang" },
        },
        { status: 401 }
      );
    }
    return NextResponse.next();
  }

  // Halaman: redirect ke /login bila cookie tidak sah
  const needsAuth =
    PROTECTED_PAGES.some((p) => routePath === p || routePath.startsWith(p + "/"));
  if (needsAuth && !authed) {
    return NextResponse.redirect(new URL(`${BASE_PATH}/login`, req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.webmanifest|sw\\.js|icons/).*)",
  ],
};
