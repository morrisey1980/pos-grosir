// src/lib/api/client.ts — SATU helper HTTP untuk seluruh UI (§3.1).
// - fetch envelope {ok,data} / {ok:false,error}
// - 401 → redirect ke /login (kecuali saat login)
// - error dilempar sebagai ApiClientError agar halaman bisa tampilkan inline/toast.

import type { ApiEnvelope, ApiErrorBody } from "@/types/api";
import { withBasePath } from "@/lib/basePath";

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fields: Record<string, string>;

  constructor(error: { code: string; message: string; fields?: Record<string, string> }, status: number) {
    super(error.message || "Permintaan gagal");
    this.name = "ApiClientError";
    this.code = error.code;
    this.status = status;
    this.fields = error.fields ?? {};
  }
}

/** Error jaringan/offline — dibedakan dari error validasi server. */
export class NetworkError extends Error {
  constructor(message = "Tidak dapat terhubung ke server") {
    super(message);
    this.name = "NetworkError";
  }
}

export interface ApiOptions extends RequestInit {
  /** Jangan arahkan ke /login saat 401 (dipakai halaman login). */
  skipAuthRedirect?: boolean;
  /** Jangan lempar error; berguna untuk probe endpoint opsional. */
  quiet?: boolean;
}

function redirectToLogin(): void {
  if (typeof window === "undefined") return;
  const next = window.location.pathname + window.location.search;
  window.location.assign(`${withBasePath("/login")}?next=${encodeURIComponent(next)}`);
}

export async function apiFetch<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { skipAuthRedirect = false, quiet = false, headers, ...init } = options;
  let response: Response;
  try {
    response = await fetch(withBasePath(path), {
      ...init,
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(headers as Record<string, string> | undefined),
      },
      cache: "no-store",
    });
  } catch (cause) {
    throw new NetworkError(cause instanceof Error ? cause.message : undefined);
  }

  let body: ApiEnvelope<T> | ApiErrorBody | null = null;
  try {
    body = (await response.json()) as ApiEnvelope<T> | ApiErrorBody;
  } catch {
    if (!response.ok) throw new ApiClientError(
      { code: "INTERNAL", message: `Server mengembalikan ${response.status}` },
      response.status
    );
    throw new NetworkError("Respons server tidak valid");
  }

  // Maintenance bukan logout: beri sinyal ke SessionProvider, JANGAN redirect
  // ke /login. Error tetap dilempar agar pemanggil bisa berhenti dengan rapi.
  if (
    response.status === 503 &&
    body &&
    !body.ok &&
    body.error?.code === "MAINTENANCE_MODE" &&
    typeof window !== "undefined"
  ) {
    window.dispatchEvent(new Event("pos:maintenance"));
  }

  if (response.status === 401 && !skipAuthRedirect) redirectToLogin();
  if (!response.ok || !body.ok) {
    const err = !body.ok && body.error
      ? body.error
      : { code: "INTERNAL", message: "Terjadi kesalahan pada server" };
    const apiError = new ApiClientError(err, response.status);
    if (!quiet) throw apiError;
    throw apiError;
  }
  return body.data;
}

export const apiGet = <T>(path: string, options?: ApiOptions): Promise<T> =>
  apiFetch<T>(path, { ...options, method: "GET" });

export const apiPost = <T>(path: string, body?: unknown, options?: ApiOptions): Promise<T> =>
  apiFetch<T>(path, {
    ...options,
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
  });

export const apiPatch = <T>(path: string, body?: unknown, options?: ApiOptions): Promise<T> =>
  apiFetch<T>(path, {
    ...options,
    method: "PATCH",
    body: body === undefined ? undefined : JSON.stringify(body),
  });

export const apiPut = <T>(path: string, body?: unknown, options?: ApiOptions): Promise<T> =>
  apiFetch<T>(path, {
    ...options,
    method: "PUT",
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** Bangun query string, mengabaikan nilai null/undefined/kosong. */
export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Pesan ramah untuk ditampilkan ke user. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiClientError || error instanceof Error) return error.message;
  return "Terjadi kesalahan. Silakan coba lagi.";
}
