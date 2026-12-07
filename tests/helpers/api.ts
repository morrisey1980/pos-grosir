// tests/helpers/api.ts — bangun NextRequest + cookie sesi asli untuk test route.

import { NextRequest } from "next/server";
import { createSession, resolveSession, type SessionUser } from "@/lib/auth/session";
import { COOKIE_NAME, signSessionCookie } from "@/lib/auth/token";
import type { Role } from "@/lib/permissions";
import { findUser } from "./db";

const USERNAME: Record<Role, string> = {
  OWNER: "owner",
  ADMIN: "admin",
  KASIR: "kasir1",
  MASTER: "master",
};

/** Sesi sungguhan (baris Session + cookie bertanda tangan), bukan mock. */
export async function signIn(role: Role): Promise<{
  cookie: string;
  session: SessionUser;
  token: string;
}> {
  const user = await findUser(USERNAME[role]);
  const { token, expiresAt } = await createSession({ userId: user.id });
  const signed = await signSessionCookie(token, expiresAt);
  return {
    cookie: `${COOKIE_NAME}=${signed}`,
    session: await resolveSession(token),
    token,
  };
}

export function request(
  method: string,
  path: string,
  opts: {
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): NextRequest {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

export function ctx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

export interface Envelope<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; fields?: Record<string, string> };
  meta?: { page: number; pageSize: number; total: number };
}

export async function json<T = unknown>(res: Response): Promise<Envelope<T>> {
  return (await res.json()) as Envelope<T>;
}
