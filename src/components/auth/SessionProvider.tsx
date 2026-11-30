"use client";

// Sesi client: hasil GET /api/auth/me disimpan di context.
// CATATAN: ini hanya untuk UX (menu/redirect). Server tetap berwenang penuh
// lewat guard() + requireSession() — lihat ARCHITECTURE.md §4.2.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { apiGet, apiPost, errorMessage } from "@/lib/api/client";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import type { MeData } from "@/types/api";

export type SessionStatus = "loading" | "authenticated" | "unauthenticated";

export interface SessionContextValue {
  status: SessionStatus;
  user: MeData["user"] | null;
  permissions: Permission[];
  shift: MeData["shift"] | null;
  error: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const KNOWN_PERMISSIONS = new Set<string>(
  Object.values(PERMISSIONS).flatMap((set) => [...set])
);

function asPermissions(values: string[] | undefined): Permission[] {
  if (!Array.isArray(values)) return [];
  return values.filter((p): p is Permission => KNOWN_PERMISSIONS.has(p));
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [user, setUser] = useState<MeData["user"] | null>(null);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [shift, setShift] = useState<MeData["shift"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await apiGet<MeData>("/api/auth/me");
      setUser(data.user);
      setPermissions(asPermissions(data.permissions));
      setShift(data.shift ?? null);
      setError(null);
      setStatus("authenticated");
    } catch (cause) {
      setUser(null);
      setPermissions([]);
      setShift(null);
      setError(errorMessage(cause));
      setStatus("unauthenticated");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      await apiPost("/api/auth/logout");
    } catch {
      // Cookie bisa saja sudah kedaluwarsa; tetap arahkan ke halaman login.
    } finally {
      setUser(null);
      setPermissions([]);
      setStatus("unauthenticated");
      window.location.assign("/login");
    }
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({ status, user, permissions, shift, error, refresh, logout }),
    [status, user, permissions, shift, error, refresh, logout]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession harus dipakai di dalam SessionProvider");
  return ctx;
}
