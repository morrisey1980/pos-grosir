// lib/services/user.ts — manajemen pengguna (OWNER only), password di-hash bcrypt.

import type { Prisma } from "@prisma/client";
import { AppError } from "@/lib/api/errors";
import type { SessionUser } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { has, type Role } from "@/lib/permissions";
import { db, withTx } from "./db";
import { audit, auditStrictInTx } from "./audit";

const userSelect = {
  id: true,
  username: true,
  name: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export interface UserDto {
  id: string;
  username: string;
  name: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
}

const toDto = (u: UserRow): UserDto => ({
  id: u.id,
  username: u.username,
  name: u.name,
  role: u.role as Role,
  isActive: u.isActive,
  mustChangePassword: u.mustChangePassword,
  createdAt: u.createdAt.toISOString(),
});

function assertOwner(session: SessionUser): void {
  if (!has(session.role, "user.manage")) {
    throw new AppError("PERMISSION_DENIED", "Manajemen pengguna hanya untuk Owner/Master");
  }
}

/** Hanya MASTER yang boleh menetapkan role MASTER (create/promote). */
function assertCanAssignRole(session: SessionUser, role: Role): void {
  if (role === "MASTER" && session.role !== "MASTER") {
    throw new AppError(
      "PERMISSION_DENIED",
      "Hanya Master yang dapat membuat atau mempromosikan pengguna menjadi Master"
    );
  }
}

/** User MASTER hanya boleh diubah oleh sesama MASTER (bukan OWNER). */
function assertCanManageTarget(
  session: SessionUser,
  target: { role: string; username: string }
): void {
  if (target.role === "MASTER" && session.role !== "MASTER") {
    throw new AppError(
      "PERMISSION_DENIED",
      `Pengguna Master (${target.username}) hanya dapat diubah oleh Master`
    );
  }
}

/** Jumlah MASTER aktif selain `excludeId` — untuk aturan "Master terakhir". */
async function otherActiveMasters(excludeId: string): Promise<number> {
  return db.user.count({
    where: { role: "MASTER", isActive: true, id: { not: excludeId } },
  });
}

export async function listUsers(session: SessionUser) {
  assertOwner(session);
  const rows = await db.user.findMany({ select: userSelect, orderBy: { username: "asc" } });
  return { items: rows.map(toDto), total: rows.length };
}

export async function getUser(id: string, session: SessionUser) {
  assertOwner(session);
  const row = await db.user.findUnique({ where: { id }, select: userSelect });
  if (!row) throw AppError.notFound("Pengguna tidak ditemukan");
  return toDto(row);
}

export async function createUser(
  input: { username: string; name: string; role: Role; password: string },
  session: SessionUser
) {
  assertOwner(session);
  assertCanAssignRole(session, input.role);
  const dup = await db.user.findUnique({ where: { username: input.username } });
  if (dup) throw new AppError("USERNAME_TAKEN", `Username ${input.username} sudah dipakai`);
  const row = await db.user.create({
    data: {
      username: input.username,
      name: input.name,
      role: input.role,
      passwordHash: await hashPassword(input.password),
      mustChangePassword: true,
    },
    select: userSelect,
  });
  await audit({
    actor: session,
    action: "USER_CREATED",
    entityType: "User",
    entityId: row.id,
    detail: { target: row.username, role: row.role },
  });
  return toDto(row);
}

export async function updateUser(
  id: string,
  input: { name?: string; role?: Role; isActive?: boolean },
  session: SessionUser
) {
  assertOwner(session);
  const target = await db.user.findUnique({
    where: { id },
    select: { ...userSelect, passwordHash: false },
  });
  if (!target) throw AppError.notFound("Pengguna tidak ditemukan");

  assertCanManageTarget(session, target);

  // Owner tidak boleh mengunci diri sendiri / menurunkan role sendiri.
  if (id === session.userId && (input.isActive === false || (input.role && input.role !== "OWNER"))) {
    throw new AppError("PERMISSION_DENIED", "Owner tidak dapat menonaktifkan atau menurunkan dirinya sendiri");
  }

  // Master tidak boleh menonaktifkan/menurunkan dirinya sendiri.
  if (
    id === session.userId &&
    session.role === "MASTER" &&
    (input.isActive === false || (input.role !== undefined && input.role !== "MASTER"))
  ) {
    throw new AppError(
      "PERMISSION_DENIED",
      "Master tidak dapat menonaktifkan atau menurunkan dirinya sendiri"
    );
  }

  // Promosi ke MASTER hanya oleh MASTER.
  if (input.role !== undefined) assertCanAssignRole(session, input.role);

  // Master terakhir tidak boleh dinonaktifkan/diturunkan.
  if (
    target.role === "MASTER" &&
    (input.isActive === false || (input.role !== undefined && input.role !== "MASTER"))
  ) {
    if ((await otherActiveMasters(id)) === 0) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Master terakhir tidak dapat dinonaktifkan atau diturunkan"
      );
    }
  }

  const row = await withTx(async (tx) => {
    const updated = await tx.user.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      select: userSelect,
    });

    if (input.role !== undefined && input.role !== target.role) {
      // OBS-01: audit strict memakai tx yang sama; kegagalan insert melempar
      // AppError(INTERNAL) sehingga update role ikut rollback.
      await auditStrictInTx(tx, {
        actor: session,
        action: "USER_ROLE_CHANGED",
        entityType: "User",
        entityId: id,
        detail: { target: updated.username, before: target.role, after: updated.role },
      });
    }
    return updated;
  });
  return toDto(row);
}

export async function resetPassword(
  id: string,
  password: string,
  session: SessionUser
) {
  assertOwner(session);
  const target = await db.user.findUnique({ where: { id }, select: { id: true, username: true, role: true } });
  if (!target) throw AppError.notFound("Pengguna tidak ditemukan");
  assertCanManageTarget(session, target);
  const row = await db.user.update({
    where: { id },
    data: { passwordHash: await hashPassword(password), mustChangePassword: true },
    select: userSelect,
  });
  await audit({
    actor: session,
    action: "USER_PASSWORD_RESET",
    entityType: "User",
    entityId: id,
    detail: { target: target.username },
  });
  return toDto(row);
}
