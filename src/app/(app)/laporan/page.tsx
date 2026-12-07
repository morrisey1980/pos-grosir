import { redirect } from "next/navigation";

// Landing /laporan → ringkasan penjualan (menu "Laporan" di sidebar).
export default function LaporanIndexPage(): never {
  redirect("/laporan/penjualan");
}
