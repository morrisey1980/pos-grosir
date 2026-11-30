import type { NextConfig } from "next";

// CSP report-only: mengamati pelanggaran tanpa memblokir aset/alur PWA & Next.
// Sengaja tanpa `upgrade-insecure-requests` agar dev HTTP LAN tetap berfungsi.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'self'",
].join("; ");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Dibaca saat headers() dipanggil, bukan saat modul dimuat, agar perilaku
  // produksi/dev dapat diuji dan HSTS tidak terkirim lewat HTTP LAN.
  headers: async () => {
    const headers = [
      // headers keamanan dasar (PWA-friendly: tanpa CSP ketat agar SW tetap jalan)
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "same-origin" },
      { key: "Content-Security-Policy-Report-Only", value: CSP_REPORT_ONLY },
    ];

    if (process.env.NODE_ENV === "production") {
      headers.push({
        key: "Strict-Transport-Security",
        value: "max-age=31536000; includeSubDomains",
      });
    }

    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
