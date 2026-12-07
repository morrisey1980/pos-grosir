// lib/services/auth.ts (M13) — login/logout/me.
// Business logic ada di sini; route handler hanya tipis (guard + envelope + cookie).

import { createHash, randomUUID } from "node:crypto";
import type { Role } from "@/lib/permissions";
import { permissionsOf } from "@/lib/permissions";
import { AppError } from "@/lib/api/errors";
import { verifyPassword } from "@/lib/auth/password";
import {
  createSession,
  revokeSessionByToken,
  type SessionUser,
} from "@/lib/auth/session";
import { db } from "./db";
import { audit } from "./audit";
import { getMaintenanceStatus, type MaintenanceStatus } from "./maintenance";

export interface LoginInput {
  username: string;
  password: string;
  ip?: string;
  userAgent?: string;
}

export interface AuthUserDto {
  id: string;
  username: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
}

export interface LoginResult {
  user: AuthUserDto;
  permissions: string[];
  /** token opaque — ONLY untuk ditaruh di cookie HttpOnly oleh route */
  token: string;
  expiresAt: Date;
}

interface UserRow {
  id: string;
  username: string;
  passwordHash: string;
  name: string;
  role: string;
  isActive: boolean;
  mustChangePassword: boolean;
}

const sha256hex = (input: string): string =>
  createHash("sha256").update(input, "utf8").digest("hex");

const toDto = (u: UserRow): AuthUserDto => ({
  id: u.id,
  username: u.username,
  name: u.name,
  role: u.role as Role,
  mustChangePassword: u.mustChangePassword,
});

/** Pesan yang sama untuk semua kegagalan — hindari user enumeration. */
const INVALID = "Username atau password salah";

const THROTTLE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;

type LoginMeta = { ip?: string; userAgent?: string };

/**
 * Dua kunci throttle yang dicekatkan:
 *  1. `user:<username>` — global per akun, Anti rotasi IP / XFF spoofing.
 *  2. `<ip>:<username>` — per asal (ip = "unknown" bila TRUST_PROXY tidak aktif).
 *
 * IP hanya dipercaya bila TRUST_PROXY=1 di balik reverse proxy tepercaya
 * (lihat komentar di app/api/auth/login/route.ts).
 */
const throttleKeys = (username: string, ip?: string): string[] => {
  const normalized = username.toLowerCase();
  return [`user:${normalized}`, `${ip ?? "unknown"}:${normalized}`];
};

/** Fail-closed: counter gagal dibaca → tolak attempt tanpa membocorkan keberadaan user. */
const temporaryRateLimit = (): AppError =>
  new AppError("RATE_LIMITED", "Terlalu banyak percobaan login. Coba lagi dalam 60 detik.", {
    status: 429,
    fields: { retryAfter: "60" },
  });

/** Detik sampai lock berakhir; 0 = tidak ada lock aktif. */
async function remainingLockSeconds(key: string): Promise<number> {
  let row;
  try {
    row = await db.loginThrottle.findUnique({
      where: { key },
      select: { firstFailedAt: true, lockedUntil: true },
    });
  } catch (e) {
    console.error("[auth] gagal membaca throttle login:", e);
    throw temporaryRateLimit();
  }
  if (!row?.lockedUntil) return 0;
  // Window yang sudah lewat mencabut lock walau lockedUntil tertinggal.
  if (row.firstFailedAt.getTime() <= Date.now() - THROTTLE_WINDOW_MS) return 0;
  return Math.max(0, Math.ceil((row.lockedUntil.getTime() - Date.now()) / 1000));
}

async function rateLimited(
  username: string,
  retryAfter: number,
  meta: LoginMeta
): Promise<never> {
  await audit({
    actor: null,
    action: "LOGIN_RATE_LIMITED",
    entityType: "Session",
    detail: { username, retryAfter },
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  throw new AppError(
    "RATE_LIMITED",
    `Terlalu banyak percobaan login. Coba lagi dalam ${retryAfter} detik.`,
    { status: 429, fields: { retryAfter: String(retryAfter) } }
  );
}

/**
 * Catat kegagalan login secara atomik di database (INSERT ... ON CONFLICT DO UPDATE).
 * Tidak ada read-modify-write: `failures = failures + 1` dihitung oleh DB sehingga
 * request paralel tidak saling menimpa. Baris baru / window lewat → failures = 1,
 * firstFailedAt = now; failures ke-5 memasang lockedUntil (hanya satu pemenang).
 */
async function recordFailedLogin(key: string): Promise<void> {
  const now = new Date();
  const windowStart = new Date(now.getTime() - THROTTLE_WINDOW_MS);
  const lockedUntil = new Date(now.getTime() + THROTTLE_WINDOW_MS);

  try {
    await db.$executeRaw`
      INSERT INTO "LoginThrottle" ("id", "key", "failures", "firstFailedAt", "lockedUntil", "updatedAt")
      VALUES (${randomUUID()}, ${key}, 1, ${now}, ${null}, ${now})
      ON CONFLICT("key") DO UPDATE SET
        "failures" = CASE
          WHEN "LoginThrottle"."firstFailedAt" <= ${windowStart}
            OR ("LoginThrottle"."lockedUntil" IS NOT NULL AND "LoginThrottle"."lockedUntil" <= ${now})
          THEN 1
          ELSE "LoginThrottle"."failures" + 1
        END,
        "firstFailedAt" = CASE
          WHEN "LoginThrottle"."firstFailedAt" <= ${windowStart}
            OR ("LoginThrottle"."lockedUntil" IS NOT NULL AND "LoginThrottle"."lockedUntil" <= ${now})
          THEN ${now}
          ELSE "LoginThrottle"."firstFailedAt"
        END,
        "lockedUntil" = CASE
          WHEN "LoginThrottle"."firstFailedAt" <= ${windowStart}
            OR ("LoginThrottle"."lockedUntil" IS NOT NULL AND "LoginThrottle"."lockedUntil" <= ${now})
          THEN NULL
          WHEN "LoginThrottle"."failures" + 1 >= ${MAX_FAILURES}
            AND "LoginThrottle"."lockedUntil" IS NULL
          THEN ${lockedUntil}
          ELSE "LoginThrottle"."lockedUntil"
        END,
        "updatedAt" = ${now}
    `;
  } catch (e) {
    // Counter gagal ditulis → jangan izinkan attempt yang tidak tercatat.
    // Error generik (429) tidak membocorkan apakah user ada atau tidak.
    console.error("[auth] gagal mencatat throttle login:", e);
    throw temporaryRateLimit();
  }
}

async function loginFailed(
  username: string,
  reason: string,
  keys: string[],
  meta: LoginMeta
): Promise<never> {
  await audit({
    actor: null,
    action: "LOGIN_FAILED",
    entityType: "Session",
    detail: { username, reason },
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  await Promise.all(keys.map(recordFailedLogin));
  throw new AppError("INVALID_CREDENTIALS", INVALID);
}

/** Verifikasi kredensial → sesi baru → audit LOGIN_SUCCESS. */
export async function login(input: LoginInput): Promise<LoginResult> {
  const meta: LoginMeta = { ip: input.ip, userAgent: input.userAgent };
  const username = input.username.trim();
  const keys = throttleKeys(username, meta.ip);

  // Cek kedua kunci SEBELUM lookup password — rotasi IP tidak bisa menghindari lock.
  const lockSeconds = await Promise.all(keys.map(remainingLockSeconds));
  const retryAfter = Math.max(0, ...lockSeconds);
  if (retryAfter > 0) return rateLimited(username, retryAfter, meta);

  const user = (await db.user.findUnique({
    where: { username },
  })) as UserRow | null;

  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    return loginFailed(username, !user ? "USER_NOT_FOUND" : "BAD_PASSWORD", keys, meta);
  }
  if (!user.isActive) {
    return loginFailed(username, "USER_INACTIVE", keys, meta);
  }

  // Kredensial valid → reset kedua kunci (termasuk baris yang sudah expired).
  try {
    await db.loginThrottle.deleteMany({ where: { key: { in: keys } } });
  } catch (e) {
    console.error("[auth] gagal menghapus throttle login:", e);
  }

  const { token, expiresAt } = await createSession({
    userId: user.id,
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
  });

  const actor: SessionUser = {
    sessionId: sha256hex(token),
    userId: user.id,
    username: user.username,
    name: user.name,
    role: user.role as Role,
    mustChangePassword: user.mustChangePassword,
    shiftStartedAt: new Date(),
    ip: meta.ip,
    userAgent: meta.userAgent,
  };

  await audit({
    actor,
    action: "LOGIN_SUCCESS",
    entityType: "Session",
    entityId: actor.sessionId,
    detail: { username: user.username, role: user.role },
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return {
    user: toDto(user),
    permissions: permissionsOf(user.role as Role),
    token,
    expiresAt,
  };
}

/** Cabut sesi aktif + audit LOGOUT (cookie dihapus oleh route). */
export async function logout(args: {
  token: string | null;
  session: SessionUser;
}): Promise<{ loggedOut: true }> {
  if (args.token) await revokeSessionByToken(args.token);
  await audit({
    actor: args.session,
    action: "LOGOUT",
    entityType: "Session",
    entityId: args.session.sessionId,
    detail: { username: args.session.username },
  });
  return { loggedOut: true };
}

/** Profil + permission list + shift untuk GET /api/auth/me (§3.2). */
export async function me(session: SessionUser): Promise<{
  user: AuthUserDto;
  permissions: string[];
  shift: { startedAt: string };
  maintenance: MaintenanceStatus;
}> {
  return {
    user: {
      id: session.userId,
      username: session.username,
      name: session.name,
      role: session.role,
      mustChangePassword: session.mustChangePassword,
    },
    permissions: permissionsOf(session.role),
    shift: { startedAt: session.shiftStartedAt.toISOString() },
    maintenance: await getMaintenanceStatus(session),
  };
}
