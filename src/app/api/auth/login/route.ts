// POST /api/auth/login — publik (satu-satunya route tanpa guard session).

import { NextRequest } from "next/server";
import { isAppError } from "@/lib/api/errors";
import { fail, ok } from "@/lib/api/response";
import { loginSchema, validate } from "@/lib/api/validate";
import {
  COOKIE_NAME,
  sessionCookieOptions,
  signSessionCookie,
} from "@/lib/auth/token";
import { login } from "@/lib/services/auth";

/**
 * XFF / X-Real-IP DIPERCAYA HANYA bila TRUST_PROXY=1 atau "true"
 * (deployment di belakang reverse proxy tepercaya). Jika tidak, klien bisa
 * memutar header untuk menghindari throttle / Mengunci IP korban → ip undefined
 * dan throttle memakai bucket "unknown" + lock global per username.
 *
 * Saat dipercaya, ambil entri TERAKHIR XFF: proxy yang menambahkan alamat
 * klien di ujung kanan, sedangkan entri pertama mudah dipalsukan klien.
 */
function clientIp(req: NextRequest): string | undefined {
  const trustProxy = (process.env.TRUST_PROXY ?? "").trim().toLowerCase();
  if (trustProxy !== "1" && trustProxy !== "true") return undefined;

  const forwarded = req.headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const ip = forwarded?.at(-1) || req.headers.get("x-real-ip")?.trim() || undefined;
  return ip?.slice(0, 64) || undefined;
}

export async function POST(req: NextRequest) {
  try {
    const body = await validate(req, loginSchema);
    const ip = clientIp(req);
    const userAgent = req.headers.get("user-agent") ?? undefined;

    const result = await login({ ...body, ip, userAgent });
    const res = ok({
      user: result.user,
      permissions: result.permissions,
    });
    // token.ts: cookie = base64url(token).exp.hmac — sesuai verifySessionCookie()
    const signed = await signSessionCookie(result.token, result.expiresAt);
    res.cookies.set(COOKIE_NAME, signed, sessionCookieOptions(result.expiresAt));
    return res;
  } catch (e) {
    if (isAppError(e)) {
      if (e.code === "RATE_LIMITED") {
        const raw = Number(e.fields?.retryAfter);
        const retryAfter = Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : 1;
        return fail(e.code, e.message, {
          status: e.status,
          headers: { "Retry-After": String(retryAfter) },
        });
      }
      return fail(e.code, e.message, { fields: e.fields, status: e.status });
    }
    throw e;
  }
}
