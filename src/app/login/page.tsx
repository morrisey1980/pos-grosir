"use client";

// Halaman login publik. Satu-satunya tempat yang memanggil /api/auth/login
// tanpa mengikuti redirect 401 otomatis dari apiFetch.

import { useRouter } from "next/navigation";
import { BASE_PATH } from "@/lib/basePath";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ApiClientError, apiPost, errorMessage } from "@/lib/api/client";

interface LoginData {
  user: { id: string; name: string; role: string; mustChangePassword: boolean };
  permissions: string[];
}

/**
 * Akun demo sesuai prisma/seed.ts.
 * Owner TIDAK menampilkan password: seed memakai SEED_OWNER_PASSWORD (rahasia
 * per-deployment), jadi password default hanya berlaku di seed lokal.
 */
const DEMO_ACCOUNTS = [
  { label: "Owner", username: "owner", password: "" },
  { label: "Admin", username: "admin", password: "Admin123!" },
  { label: "Kasir", username: "kasir1", password: "Kasir123!" },
] as const;

const DEFAULT_DEMO = DEMO_ACCOUNTS[1]; // Admin: kredensial seed selalu berlaku

/**
 * Validasi `next` untuk mencegah open redirect.
 * - `next` dari client.ts sudah ber-basePath → buang prefix agar router.push()
 *   (yang otomatis menambah basePath) tidak menghasilkan double prefix.
 * - Tolak protocol-relative (`//host`), backslash, skema absolut, dan karakter kontrol.
 */
function safeNextPath(raw: string | null): string {
  const fallback = "/kasir";
  if (!raw) return fallback;

  let path = raw;
  if (BASE_PATH && (path === BASE_PATH || path.startsWith(BASE_PATH + "/"))) {
    path = path.slice(BASE_PATH.length) || "/";
  }

  if (!path.startsWith("/")) return fallback;
  if (path.startsWith("//")) return fallback;
  if (path.includes("\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(path)) return fallback;
  // Tolak bentuk "scheme:" walau diawali slash (mis. "/javascript:..." bukan vektor
  // router, tetapi tetap ditolak demi pertahanan berlapis).
  if (/^\/[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) return fallback;
  // Jangan arahkan kembali ke halaman login (loop).
  if (path === "/login") return fallback;
  return path;
}

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState<string>(DEFAULT_DEMO.username);
  const [password, setPassword] = useState<string>(DEFAULT_DEMO.password);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [nextPath, setNextPath] = useState("/kasir");

  useEffect(() => {
    setNextPath(safeNextPath(new URLSearchParams(window.location.search).get("next")));
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFields({});

    if (!username.trim() || !password) {
      setError("Username dan password wajib diisi");
      return;
    }

    setSubmitting(true);
    try {
      await apiPost<LoginData>(
        "/api/auth/login",
        { username: username.trim(), password },
        { skipAuthRedirect: true }
      );
      router.push(nextPath);
    } catch (cause) {
      if (cause instanceof ApiClientError) {
        setError(cause.message);
        setFields(cause.fields);
      } else {
        setError(errorMessage(cause));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-8">
      <div className="w-full max-w-md">
        <div className="mb-5 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-teal-700 text-base font-bold text-white" aria-hidden>
            PG
          </div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">Masuk POS Grosir</h1>
          <p className="mt-1 text-sm text-slate-500">Toko Grosir Sejahtera</p>
        </div>

        <form
          onSubmit={onSubmit}
          noValidate
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800"
            >
              <p className="font-semibold">{error}</p>
              {Object.keys(fields).length > 0 && (
                <ul className="mt-1 list-inside list-disc text-xs">
                  {Object.entries(fields).map(([key, message]) => (
                    <li key={key}>{key}: {message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <Input
            label="Username"
            name="username"
            autoComplete="username"
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            error={fields.username}
            placeholder="kasir1"
          />

          <div className="mt-4">
            <Input
              label="Password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={fields.password}
              placeholder="••••••••"
            />
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={showPassword}
                onChange={(event) => setShowPassword(event.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Tampilkan password
            </label>
          </div>

          <Button type="submit" full size="lg" loading={submitting} className="mt-5">
            Masuk
          </Button>
        </form>

        <section className="mt-4 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">
            Akun demo (dari prisma/seed.ts)
          </h2>
          <div className="flex flex-wrap gap-2">
            {DEMO_ACCOUNTS.map((account) => (
              <button
                key={account.username}
                type="button"
                onClick={() => {
                  setUsername(account.username);
                  setPassword(account.password);
                  setError(null);
                  setFields({});
                }}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:border-teal-600 hover:bg-teal-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                aria-label={`Isi akun demo ${account.label}`}
              >
                {account.label}: {account.username}
                {account.password ? ` / ${account.password}` : " / (password khusus)"}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            Password owner ditentukan oleh <code>SEED_OWNER_PASSWORD</code> saat seed dan tidak
            ditampilkan di sini.
          </p>
        </section>
      </div>
    </main>
  );
}