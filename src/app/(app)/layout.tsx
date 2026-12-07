"use client";

// Layout area terautentikasi (§4.2): provider sesi + toast, lalu shell aplikasi.
// Pemeriksaan sesi di sini hanya untuk UX; enforcement tetap di guard() server.
// Gate maintenance: non-MASTER melihat layar penuh, MASTER tetap bekerja dengan
// banner peringatan.

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { AppShell } from "@/components/auth/AppShell";
import { SessionProvider, useSession } from "@/components/auth/SessionProvider";
import { MaintenanceBanner } from "@/components/maintenance/MaintenanceBanner";
import { MaintenanceScreen } from "@/components/maintenance/MaintenanceScreen";
import { LoadingBlock } from "@/components/ui/Layout";
import { ToastProvider } from "@/components/ui/Toast";

function AuthenticatedShell({ children }: { children: ReactNode }) {
  const { status, user, maintenance } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "unauthenticated") router.replace("/login");
  }, [status, router]);

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50" role="status">
        <LoadingBlock label="Memeriksa sesi…" />
      </div>
    );
  }

  if (status === "unauthenticated") return null;

  const isMaster = user?.role === "MASTER";
  const maintenanceActive = maintenance?.active === true;

  if (maintenanceActive && !isMaster) {
    return <MaintenanceScreen />;
  }

  return (
    <AppShell>
      {maintenanceActive && maintenance ? (
        <MaintenanceBanner status={maintenance} />
      ) : null}
      {children}
    </AppShell>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <ToastProvider>
        <AuthenticatedShell>{children}</AuthenticatedShell>
      </ToastProvider>
    </SessionProvider>
  );
}
