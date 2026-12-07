import type { Metadata, Viewport } from "next";
import "./globals.css";
import { SWRegister } from "@/components/pwa/SWRegister";

export const metadata: Metadata = {
  title: "POS Grosir",
  description: "Aplikasi POS grosir — offline-first",
  manifest: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/manifest.webmanifest`,
};

export const viewport: Viewport = {
  themeColor: "#0f172a",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="min-h-screen bg-gray-50 text-gray-900 antialiased">
        {children}
        <SWRegister />
      </body>
    </html>
  );
}
