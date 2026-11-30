"use client";

// Pembungkus tipis useSession() untuk pemeriksaan permission di UI.
// Hanya menyembunyikan menu/fitur — BUKAN pengganti enforcement server.

import { useCallback, useMemo } from "react";
import { useSession } from "@/components/auth/SessionProvider";
import { has, type Permission, type Role } from "@/lib/permissions";

export function usePermissions() {
  const { user, permissions, status, error, refresh } = useSession();

  const can = useCallback(
    (permission: Permission): boolean => {
      // Server adalah sumber kebenaran. Fallback ke matriks lokal hanya saat
      // daftar permission belum sempat dimuat (mis. sesi baru login).
      if (permissions.length > 0) return permissions.includes(permission);
      return user ? has(user.role, permission) : false;
    },
    [permissions, user]
  );

  const canAny = useCallback(
    (list: Permission[]): boolean => list.some(can),
    [can]
  );

  const canAll = useCallback(
    (list: Permission[]): boolean => list.every(can),
    [can]
  );

  return useMemo(
    () => ({
      can,
      canAny,
      canAll,
      permissions,
      role: (user?.role ?? null) as Role | null,
      user,
      status,
      error,
      refresh,
      isLoading: status === "loading",
    }),
    [can, canAny, canAll, permissions, user, status, error, refresh]
  );
}
