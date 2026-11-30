// src/middleware.ts — Lapis 1 (kasar, tanpa DB, §4.2).
// Cek: cookie sid ada + HMAC valid + belum kedaluwarsa.
// Enforcement PENUH (role, scope) ada di guard() lapis 2.

import { NextResponse, type NextRequest } from "next/server";
import { COOKIE_NAME, verifySessionCookie } from "@/lib/auth/token";

const PUBLIC = ["/login", "/api/auth/login"];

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

export default async function middleware(req: NextRequest): Promise<NextResponse> {
  const { pathname } = req.nextUrl;

  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return NextResponse.next();
  }

  const token = await verifySessionCookie(req.cookies.get(COOKIE_NAME)?.value);
  const authed = token !== null;

  if (pathname.startsWith("/api")) {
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
    PROTECTED_PAGES.some((p) => pathname === p || pathname.startsWith(p + "/"));
  if (needsAuth && !authed) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.webmanifest|sw\\.js|icons/).*)",
  ],
};
