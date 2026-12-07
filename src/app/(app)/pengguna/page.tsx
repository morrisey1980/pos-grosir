"use client";

// Manajemen pengguna — OWNER only (permission `user.manage`).
// Password tidak pernah ditampilkan/disimpan plaintext di client: input hanya
// dipakai sekali untuk dikirim ke API, lalu form ditutup.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiGet, apiPatch, apiPost, errorMessage } from "@/lib/api/client";
import {
  Badge,
  Card,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Field, Input, Select } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateID } from "@/components/ui/format";

type UserRole = "OWNER" | "ADMIN" | "KASIR" | "MASTER";

interface UserItem {
  id: string;
  name: string;
  email?: string | null;
  username?: string | null;
  role: UserRole | string;
  isActive: boolean;
  lastLoginAt?: string | null;
  mustChangePassword?: boolean;
  createdAt?: string | null;
}

interface UsersData {
  items?: UserItem[];
}

interface CreateForm {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  isActive: boolean;
}

interface EditForm {
  name: string;
  role: UserRole;
  isActive: boolean;
}

interface ResetForm {
  password: string;
  confirmation: string;
}

const ROLES: { value: UserRole; label: string }[] = [
  { value: "OWNER", label: "Owner" },
  { value: "ADMIN", label: "Admin" },
  { value: "KASIR", label: "Kasir" },
  { value: "MASTER", label: "Master (teknis)" },
];

const emptyCreateForm = (): CreateForm => ({
  name: "",
  email: "",
  password: "",
  role: "KASIR",
  isActive: true,
});

function roleBadge(role: string) {
  if (role === "OWNER") return <Badge tone="blue">OWNER</Badge>;
  if (role === "ADMIN") return <Badge tone="teal">ADMIN</Badge>;
  if (role === "MASTER") return <Badge tone="amber">MASTER</Badge>;
  return <Badge tone="slate">KASIR</Badge>;
}

/** Server memakai `username`; email dipakai UI. Turunkan username yang valid dari email. */
function usernameFromEmail(email: string): string {
  const base = email.split("@")[0]?.replace(/[^a-zA-Z0-9_.-]/g, "").toLowerCase() ?? "";
  if (base.length >= 3) return base;
  return `user${base}${Date.now().toString().slice(-4)}`;
}

export default function UsersPage() {
  const toast = useToast();
  const { can, isLoading: permissionsLoading, user: me } = usePermissions();
  const allowed = can("user.manage");
  // Hanya MASTER yang boleh membuat/mempromosikan MASTER (ditegakkan server).
  const isMaster = me?.role === "MASTER";
  const roleOptions = ROLES.filter((r) => r.value !== "MASTER" || isMaster);

  const [items, setItems] = useState<UserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<UserItem | null>(null);
  const [resetting, setResetting] = useState<UserItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [createForm, setCreateForm] = useState<CreateForm>(emptyCreateForm);
  const [editForm, setEditForm] = useState<EditForm>({ name: "", role: "KASIR", isActive: true });
  const [resetForm, setResetForm] = useState<ResetForm>({ password: "", confirmation: "" });

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setListError("");
    try {
      const data = await apiGet<UsersData>("/api/users");
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (cause) {
      setListError(errorMessage(cause));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const closeModals = useCallback(() => {
    setCreateOpen(false);
    setEditing(null);
    setResetting(null);
    setFormError("");
    setSaving(false);
  }, []);

  const openCreate = () => {
    setFormError("");
    setCreateForm(emptyCreateForm());
    setCreateOpen(true);
  };

  const openEdit = (item: UserItem) => {
    setFormError("");
    setEditForm({
      name: item.name,
      role: (ROLES.some((r) => r.value === item.role) ? item.role : "KASIR") as UserRole,
      isActive: item.isActive,
    });
    setEditing(item);
  };

  const openReset = (item: UserItem) => {
    setFormError("");
    setResetForm({ password: "", confirmation: "" });
    setResetting(item);
  };

  const submitCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    if (createForm.password.length < 8) {
      setFormError("Password minimal 8 karakter.");
      return;
    }
    setSaving(true);
    try {
      await apiPost("/api/users", {
        name: createForm.name.trim(),
        email: createForm.email.trim(),
        username: usernameFromEmail(createForm.email.trim()),
        password: createForm.password,
        role: createForm.role,
        isActive: createForm.isActive,
      });
      toast.success("Pengguna berhasil ditambahkan.");
      closeModals();
      setReloadKey((n) => n + 1);
    } catch (cause) {
      const message = errorMessage(cause);
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const submitEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing) return;
    setFormError("");
    setSaving(true);
    try {
      await apiPatch(`/api/users/${encodeURIComponent(editing.id)}`, {
        name: editForm.name.trim(),
        role: editForm.role,
        isActive: editForm.isActive,
      });
      toast.success("Data pengguna berhasil diperbarui.");
      closeModals();
      setReloadKey((n) => n + 1);
    } catch (cause) {
      const message = errorMessage(cause);
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const submitReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resetting) return;
    setFormError("");
    if (resetForm.password.length < 8) {
      setFormError("Password minimal 8 karakter.");
      return;
    }
    if (resetForm.password !== resetForm.confirmation) {
      setFormError("Konfirmasi password tidak cocok.");
      return;
    }
    setSaving(true);
    try {
      await apiPost(`/api/users/${encodeURIComponent(resetting.id)}/reset-password`, {
        password: resetForm.password,
      });
      toast.success("Password pengguna berhasil direset.");
      closeModals();
      setReloadKey((n) => n + 1);
    } catch (cause) {
      const message = errorMessage(cause);
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const columns: Column<UserItem>[] = [
    {
      key: "name",
      label: "Pengguna",
      render: (row) => (
        <div className="min-w-0">
          <p className="font-semibold text-slate-800">{row.name}</p>
          <p className="truncate text-xs text-slate-500">{row.email ?? row.username ?? "—"}</p>
        </div>
      ),
    },
    { key: "role", label: "Role", render: (row) => roleBadge(String(row.role)) },
    {
      key: "isActive",
      label: "Status",
      render: (row) =>
        row.isActive ? <Badge tone="green">AKTIF</Badge> : <Badge tone="slate">NONAKTIF</Badge>,
    },
    {
      key: "lastLoginAt",
      label: "Login terakhir",
      render: (row) => (
        <span className="text-xs text-slate-600">
          {row.lastLoginAt ? formatDateID(row.lastLoginAt, true) : "—"}
        </span>
      ),
    },
    {
      key: "actions",
      label: "Aksi",
      align: "right",
      render: (row) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button size="sm" variant="outline" onClick={() => openEdit(row)} aria-label={`Edit ${row.name}`}>
            Edit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => openReset(row)}
            aria-label={`Reset password ${row.name}`}
          >
            Reset password
          </Button>
        </div>
      ),
    },
  ];

  if (permissionsLoading) {
    return (
      <div className="p-4 sm:p-6">
        <LoadingBlock label="Memeriksa akses…" />
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="p-4 sm:p-6">
        <PageHeader title="Pengguna" subtitle="Kelola akun dan hak akses kasir." />
        <Card>
          <EmptyState
            title="Akses ditolak"
            description="Anda tidak memiliki izin untuk mengelola pengguna. Hubungi Owner jika ini keliru."
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="Pengguna"
        subtitle="Kelola akun, peran, dan kata sandi staf."
        actions={
          <Button onClick={openCreate} size="sm">
            + Tambah pengguna
          </Button>
        }
      />

      {listError && <ErrorBanner message={listError} onRetry={() => void load()} />}

      <Card>
        <DataTable
          columns={columns}
          rows={items}
          loading={loading}
          rowKey={(row) => row.id}
          emptyTitle="Belum ada pengguna"
        />
      </Card>

      <Modal open={createOpen} onClose={closeModals} title="Tambah pengguna">
        <form onSubmit={submitCreate} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <Field label="Nama lengkap" required>
            <Input
              value={createForm.name}
              onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
              required
              maxLength={100}
              autoComplete="name"
              placeholder="Nama staf"
            />
          </Field>
          <Field label="Email" required>
            <Input
              type="email"
              value={createForm.email}
              onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
              required
              autoComplete="email"
              placeholder="kasir@toko.co.id"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role" required>
              <Select
                value={createForm.role}
                onChange={(e) => setCreateForm({ ...createForm, role: e.target.value as UserRole })}
                required
              >
                {roleOptions.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Password" required hint="Minimal 8 karakter. Disimpan sebagai hash di server.">
              <Input
                type="password"
                value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                required
                minLength={8}
                maxLength={200}
                autoComplete="new-password"
                placeholder="Minimal 8 karakter"
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={createForm.isActive}
              onChange={(e) => setCreateForm({ ...createForm, isActive: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            Akun aktif
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="outline" onClick={closeModals} disabled={saving}>
              Batal
            </Button>
            <Button type="submit" loading={saving}>
              Simpan
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={editing !== null} onClose={closeModals} title="Edit pengguna">
        <form onSubmit={submitEdit} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <p className="text-xs text-slate-500">Email: {editing?.email ?? editing?.username ?? "—"}</p>
          <Field label="Nama lengkap" required>
            <Input
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              required
              maxLength={100}
              autoComplete="name"
            />
          </Field>
          <Field label="Role" required>
            <Select
              value={editForm.role}
              onChange={(e) => setEditForm({ ...editForm, role: e.target.value as UserRole })}
              required
              disabled={editing?.id === me?.id}
              hint={editing?.id === me?.id ? "Role diri sendiri tidak dapat diubah." : undefined}
            >
              {!isMaster && editForm.role === "MASTER" && (
                <option value="MASTER" disabled>
                  Master (hanya MASTER yang dapat mengubah)
                </option>
              )}
              {roleOptions.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={editForm.isActive}
              onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })}
              disabled={editing?.id === me?.id}
              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 disabled:opacity-50"
            />
            Akun aktif
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="outline" onClick={closeModals} disabled={saving}>
              Batal
            </Button>
            <Button type="submit" loading={saving}>
              Simpan perubahan
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={resetting !== null} onClose={closeModals} title="Reset password">
        <form onSubmit={submitReset} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            Password baru untuk <strong className="text-slate-800">{resetting?.name}</strong>.
          </p>
          <Field label="Password baru" required hint="Minimal 8 karakter. Pengguna akan diminta menggantinya saat login.">
            <Input
              type="password"
              value={resetForm.password}
              onChange={(e) => setResetForm({ ...resetForm, password: e.target.value })}
              required
              minLength={8}
              maxLength={200}
              autoComplete="new-password"
            />
          </Field>
          <Field label="Konfirmasi password" required>
            <Input
              type="password"
              value={resetForm.confirmation}
              onChange={(e) => setResetForm({ ...resetForm, confirmation: e.target.value })}
              required
              minLength={8}
              maxLength={200}
              autoComplete="new-password"
            />
          </Field>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="outline" onClick={closeModals} disabled={saving}>
              Batal
            </Button>
            <Button type="submit" variant="danger" loading={saving}>
              Reset password
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
