"use client";

// Layout area terautentikasi (§4.2): provider sesi + toast, lalu shell aplikasi.
// Pemeriksaan sesi di sini hanya untuk UX; enforcement tetap di guard() server.

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { AppShell } from "@/components/auth/AppShell";
import { SessionProvider, useSession } from "@/components/auth/SessionProvider";
import { LoadingBlock } from "@/components/ui/Layout";
import { ToastProvider } from "@/components/ui/Toast";

function AuthenticatedShell({ children }: { children: ReactNode }) {
  const { status } = useSession();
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

  return <AppShell>{children}</AppShell>;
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
