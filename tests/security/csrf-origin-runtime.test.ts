// Regresi AUTH-02 — meniru bentuk request middleware saat dev server di-bind 0.0.0.0.
// Di runtime, req.nextUrl.origin = http://0.0.0.0:3000, sedangkan browser
// mengirim Host/Origin http://localhost:3000 atau http://192.168.100.10:3000.

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import middleware from "@/middleware";

const BOUND_URL = "http://0.0.0.0:3000/api/auth/login";
const LOCAL = "http://localhost:3000";
const LAN = "http://192.168.100.10:3000";
const EVIL = "https://evil.example";
const ATTACKER = "http://attacker.example";

const originalTrustProxy = process.env.TRUST_PROXY;

beforeEach(() => {
  delete process.env.TRUST_PROXY;
  delete process.env.APP_ORIGIN;
  delete process.env.ALLOWED_ORIGINS;
});

afterEach(() => {
  if (originalTrustProxy === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = originalTrustProxy;
  delete process.env.APP_ORIGIN;
  delete process.env.ALLOWED_ORIGINS;
});

interface RuntimeOptions {
  host: string;
  origin: string | null;
  headers?: Record<string, string>;
}

async function runtimeRequest(opts: RuntimeOptions): Promise<NextRequest> {
  const headers = new Headers(opts.headers ?? {});
  headers.set("host", opts.host);
  if (opts.origin !== null) headers.set("origin", opts.origin);

  const req = new NextRequest(BOUND_URL, { method: "POST", headers });
  // Pastikan test benar-benar mereproduksi kondisi yang gagal, bukan URL eksplisit.
  expect(req.nextUrl.origin).toBe("http://0.0.0.0:3000");
  expect(req.headers.get("host")).toBe(opts.host);
  return req;
}

async function invoke(req: NextRequest): Promise<{
  status: number;
  body: { error?: { code?: string } } | null;
}> {
  const res = await middleware(req);
  const text = await res.text();
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as { error?: { code?: string } }) : null,
  };
}

async function statusFor(req: NextRequest): Promise<number> {
  return (await invoke(req)).status;
}

async function expectCsrfDenied(req: NextRequest): Promise<void> {
  const result = await invoke(req);
  expect(result.status).toBe(403);
  expect(result.body?.error?.code).toBe("CSRF_ORIGIN_MISMATCH");
}

describe("AUTH-02 — fallback origin pada runtime bound 0.0.0.0", () => {
  it("same-origin localhost diterima walau nextUrl.origin adalah alamat bind", async () => {
    expect(await statusFor(await runtimeRequest({ host: "localhost:3000", origin: LOCAL }))).toBe(200);
  });

  it("same-origin IP LAN diterima walau nextUrl.origin adalah alamat bind", async () => {
    expect(
      await statusFor(await runtimeRequest({ host: "192.168.100.10:3000", origin: LAN }))
    ).toBe(200);
  });

  it("cross-local ditolak 403", async () => {
    expect(
      await statusFor(await runtimeRequest({ host: "localhost:3000", origin: LAN }))
    ).toBe(403);
  });

  it("cross-LAN ditolak 403", async () => {
    expect(
      await statusFor(await runtimeRequest({ host: "192.168.100.10:3000", origin: LOCAL }))
    ).toBe(403);
  });

  it("cross-origin eksternal ditolak 403", async () => {
    expect(await statusFor(await runtimeRequest({ host: "localhost:3000", origin: EVIL }))).toBe(403);
  });

  it("DNS rebinding ditolak walau Host dan Origin sama (domain publik)", async () => {
    await expectCsrfDenied(
      await runtimeRequest({ host: "attacker.example", origin: ATTACKER })
    );
  });

  it("header forwarded diabaikan tanpa TRUST_PROXY", async () => {
    expect(
      await statusFor(
        await runtimeRequest({
          host: "localhost:3000",
          origin: EVIL,
          headers: {
            "x-forwarded-proto": "https",
            "x-forwarded-host": "evil.example",
          },
        })
      )
    ).toBe(403);
  });

  it("TRUST_PROXY=1 tanpa allowlist menolak authority forwarded eksternal", async () => {
    process.env.TRUST_PROXY = "1";
    await expectCsrfDenied(
      await runtimeRequest({
        host: "localhost:3000",
        origin: ATTACKER,
        headers: {
          "x-forwarded-proto": "http",
          "x-forwarded-host": "attacker.example",
        },
      })
    );
  });

  it("DNS rebinding dengan TRUST_PROXY=1 dan forwarded eksternal ditolak", async () => {
    process.env.TRUST_PROXY = "1";
    await expectCsrfDenied(
      await runtimeRequest({
        host: "attacker.example",
        origin: ATTACKER,
        headers: {
          "x-forwarded-proto": "http",
          "x-forwarded-host": "attacker.example",
        },
      })
    );
  });

  it("allowlist mengalahkan Host/forwarded pada bentuk runtime yang sama", async () => {
    process.env.APP_ORIGIN = LOCAL;
    process.env.TRUST_PROXY = "1";
    const headers = {
      "x-forwarded-proto": "https",
      "x-forwarded-host": "attacker.example",
    };

    expect(
      await statusFor(await runtimeRequest({ host: "attacker.example", origin: LOCAL, headers }))
    ).toBe(200);
    await expectCsrfDenied(
      await runtimeRequest({
        host: "localhost:3000",
        origin: ATTACKER,
        headers,
      })
    );
  });

  it("TRUST_PROXY hanya menerima 1/true dan memakai entri forwarded terakhir", async () => {
    const headers = {
      "x-forwarded-proto": "http, HTTPS",
      "x-forwarded-host": "spoof.internal, LOCALHOST:8443",
    };

    process.env.TRUST_PROXY = "TrUe";
    expect(
      await statusFor(
        await runtimeRequest({ host: "localhost:3000", origin: "https://localhost:8443", headers })
      )
    ).toBe(200);

    process.env.TRUST_PROXY = "yes";
    await expectCsrfDenied(
      await runtimeRequest({ host: "localhost:3000", origin: "https://localhost:8443", headers })
    );
  });

  it("forwarded proto tanpa forwarded host tidak mengubah skema Host", async () => {
    process.env.TRUST_PROXY = "1";
    const headers = { "x-forwarded-proto": "https" };

    expect(
      await statusFor(await runtimeRequest({ host: "localhost:3000", origin: LOCAL, headers }))
    ).toBe(200);
    await expectCsrfDenied(
      await runtimeRequest({
        host: "localhost:3000",
        origin: "https://localhost:3000",
        headers,
      })
    );
  });

  it("0.0.0.1 tidak dianggap authority lokal", async () => {
    await expectCsrfDenied(
      await runtimeRequest({ host: "0.0.0.1:3000", origin: "http://0.0.0.1:3000" })
    );
  });

  it("evil.localhost tidak dianggap authority lokal", async () => {
    await expectCsrfDenied(
      await runtimeRequest({ host: "evil.localhost:3000", origin: "http://evil.localhost:3000" })
    );
  });
});
