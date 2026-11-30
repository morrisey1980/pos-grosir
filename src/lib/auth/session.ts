// lib/auth/session.ts — tabel Session (ADR-5): buat/baca/cabut sesi.

import { createHash, randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/services/db";
import { AppError } from "@/lib/api/errors";
import type { Role } from "@/lib/permissions";
import {
  COOKIE_NAME,
  SESSION_MAX_AGE_SEC,
  sessionCookieOptions,
  signSessionCookie,
  verifySessionCookie,
} from "./token";

export interface SessionUser {
  sessionId: string;
  userId: string;
  username: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
  /** waktu sesi dibuat — dipakai sebagai `shift.startedAt` pada /auth/me */
  shiftStartedAt: Date;
  ip?: string;
  userAgent?: string;
}

const sha256hex = (input: string): string =>
  createHash("sha256").update(input, "utf8").digest("hex");

/** Buat sesi baru: token opaque → hash disimpan di DB, token di cookie HttpOnly. */
export async function createSession(args: {
  userId: string;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SEC * 1000);
  await db.session.create({
    data: {
      id: sha256hex(token),
      userId: args.userId,
      expiresAt,
      ip: args.ip ?? null,
      userAgent: args.userAgent?.slice(0, 500) ?? null,
    },
  });
  return { token, expiresAt };
}

export async function revokeSessionByToken(token: string): Promise<void> {
  await db.session.updateMany({
    where: { id: sha256hex(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessions(userId: string): Promise<void> {
  await db.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

interface SessionRowUser {
  id: string;
  username: string;
  name: string;
  role: string;
  isActive: boolean;
  mustChangePassword: boolean;
}

/**
 * Lapis 2: dari token → baris Session + User.
 * Melempar AppError(UNAUTHENTICATED | SESSION_EXPIRED) bila tidak sah.
 */
export async function resolveSession(token: string | null): Promise<SessionUser> {
  if (!token) throw new AppError("UNAUTHENTICATED", "Silakan login terlebih dahulu");
  const sessionId = sha256hex(token);
  const row = await db.session.findUnique({
    where: { id: sessionId },
    include: { user: true },
  });
  if (!row || row.revokedAt) throw new AppError("UNAUTHENTICATED", "Sesi tidak ditemukan");
  if (row.expiresAt.getTime() <= Date.now())
    throw new AppError("SESSION_EXPIRED", "Sesi berakhir, silakan login ulang");
  const u = row.user as SessionRowUser;
  if (!u.isActive) throw new AppError("SESSION_EXPIRED", "Akun dinonaktifkan");
  // sentuh lastSeenAt (fire-and-forget, tidak menghalangi response)
  void db.session
    .update({ where: { id: sessionId }, data: { lastSeenAt: new Date() } })
    .catch(() => undefined);
  return {
    sessionId,
    userId: u.id,
    username: u.username,
    name: u.name,
    role: u.role as Role,
    mustChangePassword: u.mustChangePassword,
    shiftStartedAt: row.createdAt,
    ip: row.ip ?? undefined,
    userAgent: row.userAgent ?? undefined,
  };
}

/** Ambil token dari cookie request (NextRequest atau cookie store). */
export async function tokenFromRequest(req: NextRequest): Promise<string | null> {
  return verifySessionCookie(req.cookies.get(COOKIE_NAME)?.value);
}

export async function tokenFromCookies(): Promise<string | null> {
  const store = await cookies();
  return verifySessionCookie(store.get(COOKIE_NAME)?.value);
}

/** Untuk server components — jalur yang sama dengan guard(). */
export async function requireSession(): Promise<SessionUser> {
  return resolveSession(await tokenFromCookies());
}

/** Set cookie sesi pada response login. */
export function attachSessionCookie(res: NextResponse, token: string, expiresAt: Date): void {
  res.cookies.set(COOKIE_NAME, token, sessionCookieOptions(expiresAt));
}

/** Hapus cookie sesi (logout). */
export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(COOKIE_NAME, "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
}
