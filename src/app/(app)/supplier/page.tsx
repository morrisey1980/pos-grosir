"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  apiFetch,
  apiGet,
  apiPost,
  apiPatch,
  errorMessage,
} from "@/lib/api/client";
import {
  PageHeader,
  Card,
  LoadingBlock,
  EmptyState,
  ErrorBanner,
  Badge,
} from "@/components/ui/Layout";
import { DataTable, type Column } from "@/components/ui/Table";
import { Field, Input, Textarea } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { formatDateID } from "@/components/ui/format";

type SupplierDto = {
  id: string;
  name: string;
  phone: string;
  address?: string | null;
  note?: string | null;
  isActive: boolean;
  createdAt: string;
};

type SupplierForm = {
  name: string;
  phone: string;
  address: string;
  note: string;
  isActive: boolean;
};

const emptyForm: SupplierForm = {
  name: "",
  phone: "",
  address: "",
  note: "",
  isActive: true,
};

export default function SuppliersPage() {
  const toast = useToast();

  const [items, setItems] = useState<SupplierDto[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<SupplierForm>(emptyForm);
  const [formErrors, setFormErrors] = useState<Partial<Record<keyof SupplierForm, string>>>({});
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<{ items: SupplierDto[] }>(
        `/api/suppliers?search=${encodeURIComponent(debouncedSearch)}`,
      );
      setItems(data?.items ?? []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    setForm(emptyForm);
    setFormErrors({});
    setFormOpen(true);
  }, []);

  const openEdit = useCallback((row: SupplierDto) => {
    setEditingId(row.id);
    setForm({
      name: row.name ?? "",
      phone: row.phone ?? "",
      address: row.address ?? "",
      note: row.note ?? "",
      isActive: row.isActive,
    });
    setFormErrors({});
    setFormOpen(true);
  }, []);

  const validate = useCallback((): boolean => {
    const next: Partial<Record<keyof SupplierForm, string>> = {};
    if (!form.name.trim()) next.name = "Nama supplier wajib diisi.";
    if (!form.phone.trim()) next.phone = "Telepon wajib diisi.";
    setFormErrors(next);
    return Object.keys(next).length === 0;
  }, [form]);

  const submit = useCallback(async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        address: form.address.trim() || undefined,
        note: form.note.trim() || undefined,
        isActive: form.isActive,
      };

      if (editingId) {
        await apiPatch(`/api/suppliers/${editingId}`, payload);
        toast.success("Supplier diperbarui.");
      } else {
        await apiPost("/api/suppliers", payload);
        toast.success("Supplier ditambahkan.");
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }, [editingId, form, load, toast, validate]);

  const deactivate = useCallback(
    async (row: SupplierDto) => {
      const confirmed = window.confirm(
        `Nonaktifkan supplier "${row.name}"? Supplier tidak akan dihapus permanen.`,
      );
      if (!confirmed) return;

      setDeletingId(row.id);
      try {
        await apiFetch(`/api/suppliers/${row.id}`, { method: "DELETE" });
        toast.success("Supplier dinonaktifkan.");
        await load();
      } catch (err) {
        toast.error(errorMessage(err));
      } finally {
        setDeletingId(null);
      }
    },
    [load, toast],
  );

  const columns = useMemo<Column<SupplierDto>[]>(
    () => [
      {
        key: "name",
        label: "Nama",
        render: (row) => <span className="font-medium text-slate-900">{row.name}</span>,
      },
      {
        key: "phone",
        label: "Telepon",
        render: (row) => <span className="text-slate-600">{row.phone || "-"}</span>,
      },
      {
        key: "address",
        label: "Alamat",
        render: (row) => <span className="text-slate-600">{row.address || "-"}</span>,
      },
      {
        key: "isActive",
        label: "Status",
        render: (row) => (
          <Badge tone={row.isActive ? "green" : "slate"}>
            {row.isActive ? "Aktif" : "Nonaktif"}
          </Badge>
        ),
      },
      {
        key: "createdAt",
        label: "Dibuat",
        render: (row) => (
          <span className="text-slate-500">{formatDateID(row.createdAt)}</span>
        ),
      },
      {
        key: "actions",
        label: "Aksi",
        render: (row) => (
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => openEdit(row)}>
              Edit
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!row.isActive || deletingId === row.id}
              loading={deletingId === row.id}
              onClick={() => void deactivate(row)}
            >
              Nonaktifkan
            </Button>
          </div>
        ),
      },
    ],
    [deactivate, deletingId, openEdit],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Supplier"
        subtitle="Kelola daftar supplier dan status aktifnya."
        actions={
          <Button type="button" onClick={openCreate}>
            Tambah Supplier
          </Button>
        }
      />

      <Card title="Daftar Supplier">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Input
            aria-label="Cari supplier"
            placeholder="Cari nama atau telepon..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full sm:max-w-xs"
          />
          <p className="text-sm text-slate-500">{items.length} supplier ditemukan</p>
        </div>

        {error ? (
          <ErrorBanner message={error} onRetry={() => void load()} />
        ) : loading ? (
          <LoadingBlock label="Memuat supplier…" />
        ) : items.length === 0 ? (
          <EmptyState
            title="Belum ada supplier"
            description={
              debouncedSearch
                ? "Tidak ada supplier yang cocok dengan pencarian."
                : "Tambahkan supplier pertama untuk mulai mencatat pembelian."
            }
          />
        ) : (
          <DataTable
            columns={columns}
            rows={items}
            rowKey={(row) => row.id}
            compact
          />
        )}
      </Card>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? "Edit Supplier" : "Tambah Supplier"}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Field label="Nama" required error={formErrors.name}>
            <Input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Nama supplier"
              disabled={saving}
              required
            />
          </Field>
          <Field label="Telepon" required error={formErrors.phone}>
            <Input
              value={form.phone}
              onChange={(event) => setForm({ ...form, phone: event.target.value })}
              placeholder="08xxxxxxxxxx"
              disabled={saving}
              required
            />
          </Field>
          <Field label="Alamat">
            <Textarea
              value={form.address}
              onChange={(event) => setForm({ ...form, address: event.target.value })}
              placeholder="Alamat lengkap"
              disabled={saving}
              rows={2}
            />
          </Field>
          <Field label="Catatan">
            <Textarea
              value={form.note}
              onChange={(event) => setForm({ ...form, note: event.target.value })}
              placeholder="Catatan tambahan"
              disabled={saving}
              rows={2}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(event) => setForm({ ...form, isActive: event.target.checked })}
              disabled={saving}
              className="h-4 w-4 rounded border-slate-300 focus-visible:ring-2 focus-visible:ring-teal-600"
            />
            Supplier aktif
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setFormOpen(false)}
              disabled={saving}
            >
              Batal
            </Button>
            <Button type="submit" loading={saving}>
              {editingId ? "Simpan Perubahan" : "Tambah Supplier"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
