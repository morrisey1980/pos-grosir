/**
 * Base path untuk deploy di subpath (mis. /demo-vibeumkm-grosir).
 * Kosong di dev/LAN. Diset lewat NEXT_PUBLIC_BASE_PATH saat build.
 */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** Prefix path absolut ("/api/...", "/login") dengan basePath. Idempoten. */
export function withBasePath(path: string): string {
  if (!BASE_PATH) return path;
  if (!path.startsWith("/")) return path;
  if (path === BASE_PATH || path.startsWith(BASE_PATH + "/")) return path;
  return `${BASE_PATH}${path}`;
}
