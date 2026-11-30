/**
 * Snapshot & inspeksi SQLite memakai node:sqlite (DatabaseSync) — tidak
 * bergantung pada binary sqlite3 CLI.
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';

export const VERIFIED_TABLES = ['Sale', 'Product', 'Customer', 'AuditLog'] as const;
export type RowCounts = Record<(typeof VERIFIED_TABLES)[number], number>;

export interface DbInspection {
  integrityCheck: string;
  rowCounts: RowCounts;
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** PRAGMA busy_timeout=5000; VACUUM INTO '<target>' pada koneksi read-only. */
export function vacuumInto(sourcePath: string, targetPath: string): void {
  if (!existsSync(sourcePath)) throw new Error(`DB sumber tidak ditemukan: ${sourcePath}`);
  const db = new DatabaseSync(sourcePath, { readOnly: true, timeout: 5000 });
  try {
    db.exec('PRAGMA busy_timeout=5000;');
    db.exec(`VACUUM INTO ${sqlLiteral(targetPath)};`);
  } finally {
    db.close();
  }
}

/** PRAGMA integrity_check + row count. Tidak pernah membaca/mencetak isi row. */
export function inspectDatabase(dbPath: string): DbInspection {
  if (!existsSync(dbPath)) throw new Error(`DB snapshot tidak ditemukan: ${dbPath}`);
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    db.exec('PRAGMA busy_timeout=5000;');
    const integrityRow = db.prepare('PRAGMA integrity_check').get();
    const integrityCheck = String(integrityRow?.['integrity_check'] ?? 'unknown');
    const rowCounts = {} as RowCounts;
    for (const table of VERIFIED_TABLES) {
      const row = db.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get();
      const value = row?.['count'];
      if (typeof value !== 'number' && typeof value !== 'bigint') {
        throw new Error(`Gagal menghitung tabel ${table}`);
      }
      rowCounts[table] = Number(value);
    }
    return { integrityCheck, rowCounts };
  } finally {
    db.close();
  }
}
