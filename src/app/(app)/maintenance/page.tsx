"use client";

// Halaman pemeliharaan — khusus MASTER. Menampilkan status lengkap dan
// kontrol enable/disable. Non-MASTER hanya melihat pesan tidak berhak.

import { Card, EmptyState, LoadingBlock, PageHeader } from "@/components/ui/Layout";
import { MaintenanceControl } from "@/components/maintenance/MaintenanceControl";
import { usePermissions } from "@/hooks/usePermissions";

export default function MaintenancePage() {
  const { role, isLoading } = usePermissions();

  if (isLoading) {
    return (
      <div className="p-4 sm:p-6">
        <LoadingBlock label="Memeriksa akses…" />
      </div>
    );
  }

  if (role !== "MASTER") {
    return (
      <div className="p-4 sm:p-6">
        <PageHeader
          title="Pemeliharaan"
          subtitle="Kontrol mode pemeliharaan sistem."
        />
        <Card>
          <EmptyState
            title="Tidak berhak"
            description="Halaman ini khusus akun MASTER. Hubungi MASTER jika Anda perlu mengubah status pemeliharaan."
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="Pemeliharaan"
        subtitle="Aktifkan mode pemeliharaan untuk mengunci sistem bagi pengguna non-MASTER."
      />

      <Card title="Status & Kontrol">
        <MaintenanceControl showDetails />
      </Card>

      <p className="mt-3 text-xs text-slate-500">
        Saat aktif, OWNER/KASIR/ADMIN menerima layar pemeliharaan dan permintaan API
        mereka ditolak dengan kode MAINTENANCE_MODE. Alasan dan detail teknis hanya
        terlihat oleh MASTER.
      </p>
    </div>
  );
}
