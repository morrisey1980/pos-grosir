// src/lib/api/origin.ts — helper AUTH-02: origin yang diharapkan untuk mutasi.
// Dipakai middleware (edge runtime): tanpa DB, tanpa Node API, tanpa logging secret.

import type { NextRequest } from "next/server";

const ALLOWED_SCHEMES = new Set(["http", "https"]);
const HOSTNAME = /^[a-z0-9._-]+$/;
const IPV6 = /^\[[0-9a-f:.%]+\]$/i;
const PORT = /^\d{1,5}$/;

const MISSING_ALLOWLIST_WARNING =
  "[csrf] APP_ORIGIN/ALLOWED_ORIGINS kosong atau tidak valid di produksi; CSRF memakai fallback origin request";

// Sekali per proses: jangan spam console tiap request.
let warnedMissingAllowlist = false;

/** Sama dengan konvensi route login: hanya percaya proxy bila diaktifkan eksplisit. */
function trustProxy(): boolean {
  const value = (process.env.TRUST_PROXY ?? "").trim().toLowerCase();
  return value === "1" || value === "true";
}

/** Entri terakhir dipakai karena entri pertama mudah dipalsukan klien. */
function lastForwarded(req: NextRequest, name: string): string | undefined {
  const raw = req.headers.get(name);
  if (!raw) return undefined;
  const entries = raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return entries.at(-1);
}

function normalizePort(raw: string): string | null {
  if (!PORT.test(raw)) return null;
  const value = Number(raw);
  return value > 0 && value <= 65535 ? raw : null;
}

/**
 * Lowercase scheme/host, port dipertahankan apa adanya.
 * Menolak userinfo, path, query, fragment, dan authority selain hostname/IPv6.
 */
export function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#@\s]+)$/i.exec(value.trim());
  if (!match) return null;

  const scheme = match[1]!.toLowerCase();
  if (!ALLOWED_SCHEMES.has(scheme)) return null;

  const rawAuthority = match[2]!;
  if (!rawAuthority || /[\s/?#@\\]/.test(rawAuthority)) return null;

  if (rawAuthority.startsWith("[")) {
    const close = rawAuthority.indexOf("]");
    if (close === -1) return null;
    const host = rawAuthority.slice(0, close + 1).toLowerCase();
    if (!IPV6.test(host)) return null;
    const rest = rawAuthority.slice(close + 1);
    if (!rest) return `${scheme}://${host}`;
    if (!rest.startsWith(":")) return null;
    const port = normalizePort(rest.slice(1));
    return port ? `${scheme}://${host}:${port}` : null;
  }

  const separator = rawAuthority.indexOf(":");
  if (separator === -1) {
    const host = rawAuthority.toLowerCase();
    return HOSTNAME.test(host) ? `${scheme}://${host}` : null;
  }

  // IPv6 tanpa tanda kurung siku ditolak agar `:` tidak disalah-artikan sebagai port.
  const rest = rawAuthority.slice(separator + 1);
  if (rest.includes(":")) return null;
  const host = rawAuthority.slice(0, separator).toLowerCase();
  const port = normalizePort(rest);
  if (!HOSTNAME.test(host) || !port) return null;
  return `${scheme}://${host}:${port}`;
}

/** Host authority tanpa port; IPv6 tetap bersiku. Dipakai klasifikasi lokal. */
function authorityHost(authority: string): string | null {
  const value = authority.trim();
  if (!value || /[\s/?#@\\,]/.test(value)) return null;

  if (value.startsWith("[")) {
    const close = value.indexOf("]");
    if (close === -1) return null;
    const host = value.slice(0, close + 1).toLowerCase();
    if (!IPV6.test(host)) return null;
    const rest = value.slice(close + 1);
    if (rest && !rest.startsWith(":")) return null;
    return host;
  }

  const separator = value.indexOf(":");
  if (separator !== -1 && !normalizePort(value.slice(separator + 1))) return null;
  const host = (separator === -1 ? value : value.slice(0, separator)).toLowerCase();
  return HOSTNAME.test(host) ? host : null;
}

/** Loopback 127/8, RFC1918/link-local, dan 0.0.0.0 eksak (bind-all saat dev). */
function isLocalIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((part) =>
    /^\d{1,3}$/.test(part) ? Number(part) : Number.NaN
  );
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;

  if (host === "0.0.0.0") return true; // BUKAN seluruh 0.0.0.0/8.
  const [a, b] = octets as [number, number, number, number];
  if (a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return a === 192 && b === 168;
}

/** IPv6 loopback/unspecified, ULA, link-local, dan IPv4-mapped lokal. */
function isLocalIpv6(host: string): boolean {
  if (host === "::" || host === "::1") return true;
  if (/^f[cd][0-9a-f]{2}(:|$)/.test(host)) return true; // fc00::/7
  if (/^fe[89ab][0-9a-f](:|$)/.test(host)) return true; // fe80::/10

  const mapped = /^::ffff:(.+)$/.exec(host);
  if (!mapped) return false;
  const tail = mapped[1]!;
  if (tail.includes(".")) return isLocalIpv4(tail);

  const groups = tail.split(":");
  if (groups.length !== 2 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) {
    return false;
  }
  const hi = Number.parseInt(groups[0]!, 16);
  const lo = Number.parseInt(groups[1]!, 16);
  return isLocalIpv4(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
}

/**
 * Fallback tanpa allowlist hanya boleh memakai authority lokal — termasuk
 * authority dari x-forwarded-host terakhir. Ini menutup DNS rebinding:
 * Host/Origin/forwarded dengan domain penyerang tidak lolos.
 */
function isLocalAuthority(authority: string): boolean {
  const host = authorityHost(authority);
  if (!host) return false;
  if (host === "localhost") return true; // BUKAN *.localhost.
  if (host.startsWith("[")) return isLocalIpv6(host.slice(1, -1));
  return isLocalIpv4(host);
}

function forwardedProto(req: NextRequest): string | undefined {
  if (!trustProxy()) return undefined;
  const proto = lastForwarded(req, "x-forwarded-proto")?.toLowerCase();
  return proto && ALLOWED_SCHEMES.has(proto) ? proto : undefined;
}

interface ForwardedOrigin {
  origin: string;
  /** Authority dari entri terakhir x-forwarded-host — ikut divalidasi lokal. */
  authority: string;
}

function forwardedOrigin(req: NextRequest): ForwardedOrigin | null {
  if (!trustProxy()) return null;
  const proto = forwardedProto(req);
  const host = lastForwarded(req, "x-forwarded-host");
  if (!proto || !host) return null;
  const origin = normalizeOrigin(`${proto}://${host}`);
  return origin ? { origin, authority: host } : null;
}

interface RequestOrigin {
  origin: string;
  source: "forwarded" | "host" | "nextUrl";
  authority: string;
}

/**
 * Origin turunan request, urutan prioritas:
 *  1. forwarded proto/host (hanya bila TRUST_PROXY eksplisit, entri terakhir);
 *  2. header Host + scheme request — ini yang dipakai browser, bukan alamat bind;
 *  3. req.nextUrl.origin bila Host tidak tersedia.
 *
 * Catatan: dev server `next dev -H 0.0.0.0` mengisi req.nextUrl.origin dengan
 * http://0.0.0.0:3000, sedangkan browser mengirim Host/Origin localhost atau IP LAN.
 */
function requestOrigin(req: NextRequest): RequestOrigin | null {
  const forwarded = forwardedOrigin(req);
  if (forwarded) {
    return {
      origin: forwarded.origin,
      source: "forwarded",
      authority: forwarded.authority,
    };
  }

  // Skema forwarded HANYA dipakai bersama x-forwarded-host (jalur forwarded).
  const scheme = req.nextUrl.protocol.replace(/:$/, "").toLowerCase();
  if (!ALLOWED_SCHEMES.has(scheme)) return null;

  const host = req.headers.get("host")?.trim();
  if (host && !host.includes(",")) {
    const fromHost = normalizeOrigin(`${scheme}://${host}`);
    if (fromHost) return { origin: fromHost, source: "host", authority: host };
  }

  // nextUrl.host sudah menyertakan port bila ada.
  const fromUrl = normalizeOrigin(req.nextUrl.origin);
  return fromUrl
    ? { origin: fromUrl, source: "nextUrl", authority: req.nextUrl.host }
    : null;
}

/**
 * Origin yang diharapkan untuk mutasi (skema + host + port).
 * Diekspor untuk kompatibilitas diagnostik; keputusan final ada di isAllowedOrigin.
 */
export function expectedOrigin(req: NextRequest): string {
  return requestOrigin(req)?.origin ?? req.nextUrl.origin;
}

/** Produksi tanpa allowlist harus bersuara, tanpa membocorkan Origin/Host/secret. */
function warnMissingAllowlist(): void {
  if (process.env.NODE_ENV !== "production") return;
  if (warnedMissingAllowlist) return;
  warnedMissingAllowlist = true;
  console.error(MISSING_ALLOWLIST_WARNING);
}

/**
 * Allowlist kanonik dari konfigurasi deployment, BUKAN dari request.
 * Dipisah koma atau whitespace; entri invalid (termasuk trailing slash) dibuang.
 * Semua entri invalid = allowlist kosong.
 */
function configuredOrigins(): Set<string> {
  const raw = [process.env.APP_ORIGIN, process.env.ALLOWED_ORIGINS]
    .filter((value): value is string => Boolean(value))
    .join(" ");

  const allowlist = new Set<string>();
  for (const entry of raw.split(/[,\s]+/)) {
    const normalized = normalizeOrigin(entry);
    if (normalized) allowlist.add(normalized);
  }
  return allowlist;
}

/**
 * Putuskan apakah header Origin diizinkan untuk mutasi.
 *
 * Bila allowlist terisi, hanya allowlist yang dipakai: `expectedOrigin(req)` dan
 * header forwarded TIDAK berperan, sehingga Host/x-forwarded-host spoof dan
 * DNS rebinding tidak bisa menyesuaikan origin yang diterima.
 *
 * Bila allowlist kosong, fallback ke origin turunan request agar dev/LAN tanpa
 * konfigurasi tetap berfungsi — tetapi SEMUA authority (Host, nextUrl, dan
 * x-forwarded-host terakhir) harus lokal (loopback/LAN).
 */
export function isAllowedOrigin(req: NextRequest, originHeader: string): boolean {
  const allowlist = configuredOrigins();
  if (allowlist.size === 0) warnMissingAllowlist();

  const candidate = normalizeOrigin(originHeader);
  if (candidate === null) return false;
  if (allowlist.size > 0) return allowlist.has(candidate);

  const expected = requestOrigin(req);
  if (!expected) return false;
  // Semua sumber fallback (Host, nextUrl, dan forwarded) harus lokal.
  if (!isLocalAuthority(expected.authority)) return false;
  return candidate === expected.origin;
}
