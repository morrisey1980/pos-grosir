"use client";

// Shell aplikasi: sidebar berbasis permission, topbar status jaringan + antrean
// sinkron, dan logout. Menu ditentukan dari usePermissions() (server adalah
// sumber kebenaran), jadi KASIR tidak melihat menu admin/owner.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { usePermissions } from "@/hooks/usePermissions";
import { useSyncQueue } from "@/hooks/useSyncQueue";
import { Button } from "@/components/ui/Button";
import { FullscreenButton } from "@/components/ui/FullscreenButton";
import { Badge } from "@/components/ui/Layout";
import { useToast } from "@/components/ui/Toast";
import type { Permission, Role } from "@/lib/permissions";
import { useSession } from "./SessionProvider";

interface NavItem {
  href: string;
  label: string;
  glyph: string;
  permission?: Permission;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: "Transaksi",
    items: [
      { href: "/kasir", label: "Kasir", glyph: "▣", permission: "sale.create" },
      { href: "/antrean", label: "Antrean Sync", glyph: "⇅" },
      { href: "/profil", label: "Profil", glyph: "◉" },
    ],
  },
  {
    title: "Master & Penjualan",
    items: [
      { href: "/produk", label: "Produk", glyph: "▤", permission: "product.view" },
      { href: "/pelanggan", label: "Pelanggan", glyph: "♙", permission: "customer.view.full" },
      { href: "/supplier", label: "Supplier", glyph: "⌂", permission: "stock.in" },
      { href: "/stok", label: "Stok", glyph: "▥", permission: "stock.in" },
      { href: "/piutang", label: "Piutang", glyph: "◫", permission: "receivable.view" },
      { href: "/transaksi", label: "Penjualan", glyph: "≡", permission: "sale.view" },
      { href: "/laporan", label: "Laporan", glyph: "▦", permission: "report.sales" },
    ],
  },
  {
    title: "Administrasi",
    items: [
      { href: "/pengguna", label: "User", glyph: "♟", permission: "user.manage" },
      { href: "/pengaturan", label: "Pengaturan", glyph: "⚙", permission: "settings.manage" },
      { href: "/maintenance", label: "Pemeliharaan", glyph: "⚑", permission: "maintenance.manage" },
      { href: "/audit", label: "Audit", glyph: "◎", permission: "audit.view" },
      { href: "/laporan/laba", label: "Laporan laba", glyph: "◈", permission: "report.profit" },
    ],
  },
];

const ROLE_TONE: Record<Role, "teal" | "blue" | "slate" | "amber"> = {
  OWNER: "teal",
  ADMIN: "blue",
  KASIR: "slate",
  MASTER: "amber",
};

function Sidebar({
  open,
  onClose,
  pathname,
  can,
  role,
}: {
  open: boolean;
  onClose: () => void;
  pathname: string;
  can: (permission: Permission) => boolean;
  role: Role | null;
}) {
  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.permission || can(item.permission)),
  })).filter((group) => group.items.length > 0);

  return (
    <>
      {open && (
        <button
          type="button"
          aria-label="Tutup menu"
          className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden"
          onClick={onClose}
        />
      )}
      <aside
        aria-label="Menu utama"
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white shadow-sm transition-transform duration-200 lg:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-100 px-4">
          <Link
            href="/kasir"
            onClick={onClose}
            className="flex items-center gap-2 rounded-lg font-bold text-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <span aria-hidden className="grid h-8 w-8 place-items-center rounded-lg bg-teal-700 text-sm text-white">
              PG
            </span>
            <span className="leading-tight">
              POS Grosir
              <small className="block text-[10px] font-medium text-slate-500">Toko Sejahtera</small>
            </span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup menu"
            className="rounded-lg px-2 py-1 text-lg text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 lg:hidden"
          >
            ×
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-3" aria-label="Navigasi halaman">
          {groups.map((group) => (
            <div key={group.title} className="mb-4">
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {group.title}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={onClose}
                        aria-current={active ? "page" : undefined}
                        className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                          active
                            ? "bg-teal-50 text-teal-800"
                            : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                        }`}
                      >
                        <span aria-hidden className="w-5 text-center text-base text-slate-400">
                          {item.glyph}
                        </span>
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-100 px-4 py-3 text-[11px] text-slate-400">
          Role: {role ?? "—"} · Menu mengikuti hak akses
        </div>
      </aside>
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { can, role, user } = usePermissions();
  const { logout } = useSession();
  const pathname = usePathname();
  const online = useOnlineStatus();
  const { pendingCount, reviewCount, syncing, flush } = useSyncQueue();
  const toast = useToast();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  const onSync = useCallback(async () => {
    const before = pendingCount;
    await flush();
    if (before > 0) toast.info("Sinkronisasi antrean selesai. Cek status tiap item di halaman Antrean Sync.");
  }, [flush, pendingCount, toast]);

  const onLogout = useCallback(async () => {
    setLoggingOut(true);
    // SessionProvider.logout memanggil POST /api/auth/logout lalu redirect /login.
    await logout();
  }, [logout]);

  return (
    <div className="min-h-screen bg-slate-50">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        pathname={pathname}
        can={can}
        role={role}
      />

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur sm:gap-3 sm:px-5">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Buka menu"
            aria-expanded={sidebarOpen}
            className="rounded-lg border border-slate-200 px-2.5 py-2 text-slate-600 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 lg:hidden"
          >
            <span aria-hidden>☰</span>
          </button>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-800">
              {user?.name ?? "Pengguna"}
            </p>
            <div className="mt-0.5 flex items-center gap-2">
              {role && <Badge tone={ROLE_TONE[role]}>{role}</Badge>}
              <Badge tone={online ? "green" : "red"}>
                <span aria-hidden>{online ? "●" : "○"}</span> {online ? "Online" : "Offline"}
              </Badge>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {(pendingCount > 0 || reviewCount > 0) && (
              <Link
                href="/antrean"
                className="hidden rounded-lg px-2 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 sm:block"
              >
                {pendingCount} antrean{reviewCount > 0 ? ` · ${reviewCount} review` : ""}
              </Link>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => void onSync()}
              loading={syncing}
              disabled={!online || syncing || pendingCount === 0}
              aria-label="Sinkronkan antrean sekarang"
            >
              Sinkron{pendingCount > 0 ? ` (${pendingCount})` : ""}
            </Button>
            <FullscreenButton />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void onLogout()}
              loading={loggingOut}
              aria-label="Keluar dari aplikasi"
            >
              Keluar
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6">{children}</main>
      </div>
    </div>
  );
}
