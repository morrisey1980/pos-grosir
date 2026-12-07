// lib/auth/token.ts — cookie `sid` = base64url(token) . exp . hmac  (§4.2 lapis 1)
//
// Middleware (edge, tanpa DB) cukup: cek HMAC + cek exp.
// Lapis 2 (guard) meng-hash token → Session.id di tabel Session (sha256(token)).
// Web Crypto saja agar berjalan sama di edge & node runtime.

const enc = new TextEncoder();

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET belum di-set di .env");
  return s;
}

function b64url(data: ArrayBuffer | Uint8Array | string): string {
  const bytes =
    typeof data === "string"
      ? enc.encode(data)
      : data instanceof Uint8Array
        ? data
        : new Uint8Array(data);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): string {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function hmac(data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return b64url(sig);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const COOKIE_NAME = "sid";
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 hari

/** Bentuk cookie: `<base64url(token)>.<expEpochDetik>.<hmac(base64url.exp)>` */
export async function signSessionCookie(
  token: string,
  expiresAt: Date
): Promise<string> {
  const head = `${b64url(token)}.${Math.floor(expiresAt.getTime() / 1000)}`;
  const sig = await hmac(head);
  return `${head}.${sig}`;
}

/** Verifikasi cookie → token asli, atau null bila rusak/kedaluwarsa. */
export async function verifySessionCookie(value: string | undefined | null): Promise<string | null> {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [b64, exp, sig] = parts;
  if (!b64 || !exp || !sig) return null;
  let expected: string;
  try {
    expected = await hmac(`${b64}.${exp}`);
  } catch {
    return null;
  }
  if (!constantTimeEqual(expected, sig)) return null;
  const expMs = Number(exp) * 1000;
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return null;
  try {
    return fromB64url(b64);
  } catch {
    return null;
  }
}

/**
 * Cookie options seragam (HttpOnly, SameSite=Lax, Secure di prod).
 *
 * `path` mengikuti basePath agar cookie tidak terkirim ke aplikasi lain yang
 * berbagi domain (mis. demo koperasi di `agenticcoder.my.id`). Deploy di root
 * (basePath kosong) tetap memakai "/".
 */
export function sessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: process.env.NEXT_PUBLIC_BASE_PATH || "/",
    expires: expiresAt,
    maxAge: SESSION_MAX_AGE_SEC,
  };
}
