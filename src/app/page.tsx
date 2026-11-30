import { redirect } from "next/navigation";

// §1: root → /kasir atau /login. Middleware yang mengarahkan bila belum login.
export default function Home() {
  redirect("/kasir");
}
