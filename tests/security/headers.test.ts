// tests/security/headers.test.ts — regresi CONFIG-01 (header keamanan Next.js).
// Menguji konfigurasi secara langsung tanpa menyalakan server atau mengubah SW.

import { afterEach, describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

type ResponseHeader = { key: string; value: string };

// Next mendeklarasikan NODE_ENV readonly; ini hanya "view" mutable dari objek
// process.env yang sama, bukan objek baru — aman untuk pengujian.
const env = process.env as Record<string, string | undefined>;
const ORIGINAL_NODE_ENV = env.NODE_ENV;

afterEach(() => {
  // Lingkungan test dipakai bersama; kembalikan nilai semula setelah tiap kasus.
  if (ORIGINAL_NODE_ENV === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = ORIGINAL_NODE_ENV;
});

async function configuredHeaders(): Promise<ResponseHeader[]> {
  const defineHeaders = nextConfig.headers;
  if (!defineHeaders) throw new Error("nextConfig.headers harus didefinisikan");
  const routes = await defineHeaders();
  const route = routes.find((candidate) => candidate.source === "/:path*");
  if (!route) throw new Error("Route '/:path*' tidak ditemukan");
  return route.headers;
}

function requireHeader(headers: ResponseHeader[], key: string): string {
  const header = headers.find(
    (candidate) => candidate.key.toLowerCase() === key.toLowerCase()
  );
  if (!header) throw new Error(`Header ${key} tidak ditemukan`);
  return header.value;
}

describe("CONFIG-01 — header keamanan", () => {
  it("mempertahankan tiga header dasar dan tidak menambah CORS wildcard", async () => {
    const headers = await configuredHeaders();

    expect(requireHeader(headers, "X-Frame-Options")).toBe("SAMEORIGIN");
    expect(requireHeader(headers, "X-Content-Type-Options")).toBe("nosniff");
    expect(requireHeader(headers, "Referrer-Policy")).toBe("same-origin");

    const keys = headers.map((header) => header.key.toUpperCase());
    expect(keys).not.toContain("ACCESS-CONTROL-ALLOW-ORIGIN");
    expect(keys.some((key) => key.startsWith("ACCESS-CONTROL-"))).toBe(false);
    expect(headers.some((header) => header.value === "*")).toBe(false);
  });

  it("CSP hanya report-only, ramah PWA, tanpa upgrade-insecure-requests", async () => {
    const headers = await configuredHeaders();
    const csp = requireHeader(headers, "Content-Security-Policy-Report-Only");

    expect(csp.split("; ")).toEqual([
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "worker-src 'self'",
      "manifest-src 'self'",
      "frame-ancestors 'self'",
    ]);
    expect(csp).not.toContain("upgrade-insecure-requests");

    const keys = headers.map((header) => header.key.toLowerCase());
    expect(keys).not.toContain("content-security-policy");
    expect(keys.filter((key) => key === "content-security-policy-report-only")).toHaveLength(1);
  });

  it("HSTS hanya dikirim saat NODE_ENV=production", async () => {
    env.NODE_ENV = "production";
    let headers = await configuredHeaders();
    expect(requireHeader(headers, "Strict-Transport-Security")).toBe(
      "max-age=31536000; includeSubDomains"
    );

    for (const nodeEnv of ["development", "test"]) {
      env.NODE_ENV = nodeEnv;
      headers = await configuredHeaders();
      expect(
        headers.some(
          (header) => header.key.toLowerCase() === "strict-transport-security"
        )
      ).toBe(false);
    }

    delete env.NODE_ENV;
    headers = await configuredHeaders();
    expect(
      headers.some(
        (header) => header.key.toLowerCase() === "strict-transport-security"
      )
    ).toBe(false);
  });
});
