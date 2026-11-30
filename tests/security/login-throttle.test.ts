// tests/security/login-throttle.test.ts — regresi P0 AUTH-01.
// Integration test: login()/route + LoginThrottle + AuditLog di DB test.
// Throttle memakai dua kunci: `${ip}:${username}` dan `user:${username}`.

import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/auth/login/route";
import { AppError } from "@/lib/api/errors";
import { hashPassword } from "@/lib/auth/password";
import { login } from "@/lib/services/auth";
import { db } from "@/lib/services/db";
import { json, request } from "../helpers/api";

const WRONG = "WrongPassword123!";
const createdUsernames: string[] = [];
const createdIpKeys: string[] = [];

async function createUser(): Promise<{ username: string; password: string }> {
  // username throwaway — tidak pernah memakai akun demo seed.
  const username = `ratelimituser${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const password = "CorrectPassword123!";
  await db.user.create({
    data: {
      username,
      passwordHash: await hashPassword(password),
      name: "Uji rate limit",
      role: "KASIR",
    },
  });
  createdUsernames.push(username);
  return { username, password };
}

function trackIpKey(ip: string, username: string): string {
  const key = `${ip}:${username.toLowerCase()}`;
  createdIpKeys.push(key);
  return key;
}

function globalKey(username: string): string {
  return `user:${username.toLowerCase()}`;
}

async function loginError(input: {
  username: string;
  password: string;
  ip?: string;
}): Promise<AppError> {
  try {
    await login(input);
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("login() seharusnya menolak kredensial ini");
}

afterEach(async () => {
  const usernames = createdUsernames.splice(0);
  const ipKeys = createdIpKeys.splice(0);
  // Kunci global juga harus dibersihkan, kalau tidak test DB tercemar.
  const keys = [...new Set([...ipKeys, ...usernames.map(globalKey)])];
  if (keys.length) await db.loginThrottle.deleteMany({ where: { key: { in: keys } } });
  if (usernames.length) {
    await db.user.deleteMany({ where: { username: { in: usernames } } });
  }
});

describe("AUTH-01 — throttle login persisten", () => {
  it("5 password salah mencatat failures=5 + lockedUntil pada kedua kunci; ke-6 RATE_LIMITED 429", async () => {
    const { username } = await createUser();
    const ip = "203.0.113.10";
    const key = trackIpKey(ip, username);

    for (let i = 0; i < 5; i++) {
      const err = await loginError({ username, password: WRONG, ip });
      expect(err).toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });
    }

    const row = await db.loginThrottle.findUniqueOrThrow({ where: { key } });
    expect(row.failures).toBe(5);
    expect(row.lockedUntil).not.toBeNull();
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now());

    const userRow = await db.loginThrottle.findUniqueOrThrow({
      where: { key: globalKey(username) },
    });
    expect(userRow.failures).toBe(5);
    expect(userRow.lockedUntil!.getTime()).toBeGreaterThan(Date.now());

    const err = await loginError({ username, password: WRONG, ip });
    expect(err).toMatchObject({ code: "RATE_LIMITED", status: 429 });
    const retryAfter = Number(err.fields?.retryAfter);
    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
    expect(await db.loginThrottle.findUniqueOrThrow({ where: { key } })).toMatchObject({
      failures: 5,
    });

    const audits = await db.auditLog.findMany({
      where: { action: "LOGIN_RATE_LIMITED", entityType: "Session", ip },
    });
    expect(audits).toHaveLength(1);
    expect(JSON.parse(audits[0]!.detail ?? "{}")).toMatchObject({
      username,
      retryAfter,
    });
  });

  it("lock global per username mengunci IP lain; user lain tetap sukses; reset menghapus kedua kunci", async () => {
    const first = await createUser();
    const other = await createUser();
    const ipA = "203.0.113.20";
    const ipB = "203.0.113.21";
    const keyA = trackIpKey(ipA, first.username);
    const keyUser = globalKey(first.username);

    for (let i = 0; i < 5; i++) {
      await loginError({ username: first.username, password: WRONG, ip: ipA });
    }

    // IP lain tidak bisa menghindari lockout akun (kunci `user:` aktif).
    trackIpKey(ipB, first.username);
    const otherIp = await loginError({
      username: first.username,
      password: first.password, // kredensial benar pun tetap ditolak
      ip: ipB,
    });
    expect(otherIp).toMatchObject({ code: "RATE_LIMITED", status: 429 });

    // Variasi huruf besar memakai kunci global yang sama.
    const mixed = await loginError({
      username: first.username.toUpperCase(),
      password: WRONG,
      ip: ipA,
    });
    expect(mixed.code).toBe("RATE_LIMITED");

    // Username lain pada IP yang sama tidak terkena lock.
    const otherResult = await login({
      username: other.username,
      password: other.password,
      ip: ipA,
    });
    expect(otherResult.user.username).toBe(other.username);

    // Simulasikan window lewat pada kedua kunci, lalu sukses harus menghapus keduanya.
    await db.loginThrottle.updateMany({
      where: { key: { in: [keyA, keyUser] } },
      data: { lockedUntil: null },
    });
    const ok = await login({ username: first.username, password: first.password, ip: ipA });
    expect(ok.user.username).toBe(first.username);
    expect(await db.loginThrottle.findUnique({ where: { key: keyA } })).toBeNull();
    expect(await db.loginThrottle.findUnique({ where: { key: keyUser } })).toBeNull();
  });

  it("5 login gagal paralel tetap mengunci kunci global", async () => {
    const { username } = await createUser();
    const ip = "203.0.113.40";
    trackIpKey(ip, username);

    const errors = await Promise.all(
      Array.from({ length: 5 }, () =>
        loginError({ username, password: WRONG, ip })
      )
    );
    // Counter atomik: sebelum lock penuh boleh ada INVALID_CREDENTIALS,
    // sisanya RATE_LIMITED; keduanya bukan keberhasilan login.
    for (const err of errors) {
      expect(["INVALID_CREDENTIALS", "RATE_LIMITED"]).toContain(err.code);
    }

    const row = await db.loginThrottle.findUniqueOrThrow({
      where: { key: globalKey(username) },
    });
    expect(row.failures).toBeGreaterThanOrEqual(5);
    expect(row.lockedUntil).not.toBeNull();
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now());

    const sixth = await loginError({ username, password: WRONG, ip });
    expect(sixth).toMatchObject({ code: "RATE_LIMITED", status: 429 });
  });

  it("route login mengirim header Retry-After pada response 429", async () => {
    const { username } = await createUser();
    const ip = "203.0.113.30";
    trackIpKey(ip, username);

    for (let i = 0; i < 5; i++) {
      await loginError({ username, password: WRONG, ip });
    }

    // x-forwarded-for diabaikan bila TRUST_PROXY tidak aktif; route memakai
    // ip undefined, tetapi kunci global `user:` tetap memblokir.
    const res = await POST(
      request("POST", "/api/auth/login", {
        body: { username, password: WRONG },
      })
    );
    expect(res.status).toBe(429);
    const retryAfter = Number(res.headers.get("Retry-After"));
    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    // Route memakai header Retry-After (bukan field body) sesuai kontrak AUTH-01.
    expect(await json(res)).toMatchObject({
      ok: false,
      error: { code: "RATE_LIMITED" },
    });
  });
});
