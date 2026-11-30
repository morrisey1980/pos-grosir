// tests/security/csrf-origin.test.ts — regresi AUTH-02.
// Mutasi POST/PATCH/PUT/DELETE: Origin/Sec-Fetch-Site divalidasi di middleware.

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import middleware from "@/middleware";
import { COOKIE_NAME, signSessionCookie } from "@/lib/auth/token";

const LAN_ORIGIN = "http://192.168.1.10:3000";
const API_PATH = "/api/produk";
const LOGIN_PATH = "/api/auth/login";
const EVIL_ORIGIN = "https://evil.example";

const originalTrustProxy = process.env.TRUST_PROXY;

beforeEach(() => {
  delete process.env.TRUST_PROXY;
  delete process.env.APP_ORIGIN;
  delete process.env.ALLOWED_ORIGINS;
  // Jaga flag warning tetap awal untuk test produksi di bawah.
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(() => {
  if (originalTrustProxy === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = originalTrustProxy;
  // Allowlist sengaja dihapus, bukan dikembalikan: jangan bocor ke test lain.
  delete process.env.APP_ORIGIN;
  delete process.env.ALLOWED_ORIGINS;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

interface RequestOptions {
  base?: string;
  path?: string;
  method?: string;
  /** null = header Origin tidak dikirim sama sekali. */
  origin?: string | null;
  headers?: Record<string, string>;
  withCookie?: boolean;
}

async function makeRequest(opts: RequestOptions = {}): Promise<NextRequest> {
  const {
    base = LAN_ORIGIN,
    path = API_PATH,
    method = "POST",
    origin = LAN_ORIGIN,
    headers = {},
    withCookie = true,
  } = opts;

  const finalHeaders = new Headers(headers);
  if (origin !== null) finalHeaders.set("origin", origin);
  if (withCookie) {
    const value = await signSessionCookie("csrf-origin-test", new Date(Date.now() + 60_000));
    finalHeaders.set("cookie", `${COOKIE_NAME}=${value}`);
  }

  return new NextRequest(`${base}${path}`, { method, headers: finalHeaders });
}

async function invoke(req: NextRequest): Promise<{
  status: number;
  body: { ok?: boolean; error?: { code?: string; message?: string } } | null;
}> {
  const res = await middleware(req);
  const text = await res.text();
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as { ok?: boolean; error?: { code?: string; message?: string } }) : null,
  };
}

function expectCsrfDenied(result: { status: number; body: { error?: { code?: string } } | null }): void {
  expect(result.status).toBe(403);
  expect(result.body?.error?.code).toBe("CSRF_ORIGIN_MISMATCH");
}

describe("AUTH-02 — validasi Origin/Sec-Fetch-Site untuk mutasi", () => {
  it("same-origin (http://IP:3000 dan fetch PWA) diizinkan", async () => {
    const result = await invoke(
      await makeRequest({ headers: { "sec-fetch-site": "same-origin" } })
    );

    expect(result.status).toBe(200);
    expect(result.body?.error?.code).not.toBe("CSRF_ORIGIN_MISMATCH");
  });

  it("cross-origin ditolak 403", async () => {
    const result = await invoke(await makeRequest({ origin: EVIL_ORIGIN }));

    expectCsrfDenied(result);
  });

  it("Sec-Fetch-Site: cross-site ditolak 403 walau Origin absen", async () => {
    const result = await invoke(
      await makeRequest({
        origin: null,
        headers: { "sec-fetch-site": "cross-site" },
      })
    );

    expectCsrfDenied(result);
  });

  it("Origin absen dan bukan cross-site diizinkan (klien non-browser / tablet LAN)", async () => {
    const result = await invoke(
      await makeRequest({
        origin: null,
        headers: { "sec-fetch-site": "same-site" },
      })
    );

    expect(result.status).toBe(200);
  });

  it("TRUST_PROXY=1 memakai entri terakhir x-forwarded-proto/x-forwarded-host", async () => {
    process.env.TRUST_PROXY = "1";
    const result = await invoke(
      await makeRequest({
        base: "http://127.0.0.1:3000",
        origin: "https://localhost:8443",
        headers: {
          "x-forwarded-proto": "http, HTTPS",
          "x-forwarded-host": "spoof.internal, LOCALHOST:8443",
        },
      })
    );

    expect(result.status).toBe(200);
  });

  it("TRUST_PROXY=TRUE (case-insensitive) juga dipercaya", async () => {
    process.env.TRUST_PROXY = "TrUe";
    const result = await invoke(
      await makeRequest({
        base: "http://127.0.0.1:3000",
        origin: "https://localhost:8443",
        headers: {
          "x-forwarded-proto": "HTTPS",
          "x-forwarded-host": "LOCALHOST:8443",
        },
      })
    );

    expect(result.status).toBe(200);
  });

  it("TRUST_PROXY mati mengabaikan header forwarded yang dipalsukan", async () => {
    process.env.TRUST_PROXY = "0";
    const result = await invoke(
      await makeRequest({
        base: "http://127.0.0.1:3000",
        origin: "https://localhost:8443",
        headers: {
          "x-forwarded-proto": "https",
          "x-forwarded-host": "localhost:8443",
        },
      })
    );

    expectCsrfDenied(result);
  });

  it("POST login same-origin tidak diblokir CSRF check", async () => {
    const allowed = await invoke(
      await makeRequest({ path: LOGIN_PATH, withCookie: false })
    );
    expect(allowed.status).toBe(200);

    // Cek CSRF berjalan sebelum pengecualian rute publik.
    const denied = await invoke(
      await makeRequest({
        path: LOGIN_PATH,
        origin: EVIL_ORIGIN,
        withCookie: false,
      })
    );
    expectCsrfDenied(denied);
  });

  it("APP_ORIGIN dipakai walau Host/x-forwarded-host berbeda/spoof", async () => {
    process.env.APP_ORIGIN = "https://pos.example:8443";
    process.env.TRUST_PROXY = "1";

    const result = await invoke(
      await makeRequest({
        base: "http://127.0.0.1:3000",
        origin: "https://pos.example:8443",
        headers: {
          host: "evil.example",
          "x-forwarded-proto": "http",
          "x-forwarded-host": "evil.example",
        },
      })
    );

    expect(result.status).toBe(200);
  });

  it("Origin di luar allowlist ditolak walau forwarded header sesuai penyerang", async () => {
    process.env.APP_ORIGIN = "https://pos.example:8443";
    process.env.TRUST_PROXY = "1";

    const result = await invoke(
      await makeRequest({
        base: "http://127.0.0.1:3000",
        origin: "https://attacker.example",
        headers: {
          "x-forwarded-proto": "https",
          "x-forwarded-host": "attacker.example",
        },
      })
    );

    expectCsrfDenied(result);
  });

  it("ALLOWED_ORIGINS menerima beberapa origin dengan normalisasi huruf besar/spasi", async () => {
    process.env.ALLOWED_ORIGINS = " HTTPS://A.Example:8443 ,  http://B.Example:3000  ";

    const first = await invoke(
      await makeRequest({ origin: "https://a.example:8443" })
    );
    expect(first.status).toBe(200);

    const second = await invoke(
      await makeRequest({ origin: "http://b.example:3000" })
    );
    expect(second.status).toBe(200);

    const outside = await invoke(
      await makeRequest({ origin: "http://c.example:3000" })
    );
    expectCsrfDenied(outside);
  });

  it("APP_ORIGIN dan ALLOWED_ORIGINS digabung jadi satu allowlist", async () => {
    process.env.APP_ORIGIN = "https://primary.example";
    process.env.ALLOWED_ORIGINS = "http://secondary.example:3000";

    const primary = await invoke(
      await makeRequest({ origin: "https://primary.example" })
    );
    expect(primary.status).toBe(200);

    const secondary = await invoke(
      await makeRequest({ origin: "http://secondary.example:3000" })
    );
    expect(secondary.status).toBe(200);

    const outside = await invoke(
      await makeRequest({ origin: "https://outside.example" })
    );
    expectCsrfDenied(outside);
  });

  it("produksi tanpa allowlist memberi peringatan sekali tanpa nilai request", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.APP_ORIGIN;
    delete process.env.ALLOWED_ORIGINS;

    const message =
      "[csrf] APP_ORIGIN/ALLOWED_ORIGINS kosong atau tidak valid di produksi; CSRF memakai fallback origin request";
    const csrfCalls = () => errorSpy.mock.calls.filter((call) => call[0] === message);

    const first = await invoke(await makeRequest());
    expect(first.status).toBe(200); // fallback dev/LAN tetap jalan
    expect(errorSpy).toHaveBeenCalledWith(message);
    expect(csrfCalls()).toHaveLength(1);

    // Flag module-level: request berikutnya tidak mengulang warning.
    await invoke(await makeRequest());
    expect(csrfCalls()).toHaveLength(1);
  });
});
