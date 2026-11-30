// lib/api/response.ts — envelope seragam (§3.1)

import { NextResponse } from "next/server";
import type { ApiErrorCode } from "@/lib/domain/types";
import { statusForCode } from "./errors";

export interface ListMeta {
  page: number;
  pageSize: number;
  total: number;
}

export function ok<T>(data: T, meta?: ListMeta, init?: ResponseInit): NextResponse {
  const body = meta ? { ok: true as const, data, meta } : { ok: true as const, data };
  return NextResponse.json(body, init);
}

export function created<T>(data: T, meta?: ListMeta): NextResponse {
  return ok(data, meta, { status: 201 });
}

export function fail(
  code: ApiErrorCode,
  message: string,
  opts?: { fields?: Record<string, string>; status?: number; headers?: HeadersInit }
): NextResponse {
  return NextResponse.json(
    { ok: false as const, error: { code, message, ...(opts?.fields ? { fields: opts.fields } : {}) } },
    { status: opts?.status ?? statusForCode(code), headers: opts?.headers }
  );
}
