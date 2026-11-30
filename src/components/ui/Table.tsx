"use client";

import type { ReactNode } from "react";
import { EmptyState, LoadingBlock } from "./Layout";

export interface Column<T> {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  className?: string;
  render: (row: T) => ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  loading = false,
  emptyTitle,
  rowKey,
  compact = false,
}: {
  columns: Column<T>[];
  rows: T[];
  loading?: boolean;
  emptyTitle?: string;
  rowKey: (row: T, index: number) => string;
  compact?: boolean;
}) {
  if (loading) return <LoadingBlock />;
  if (rows.length === 0) return <EmptyState title={emptyTitle} />;
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={`whitespace-nowrap px-3 ${compact ? "py-2" : "py-3"} ${
                  col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"
                } ${col.className ?? ""}`}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70">
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-3 ${compact ? "py-2" : "py-2.5"} align-middle ${
                    col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"
                  } ${col.className ?? ""}`}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReportTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: (string | number)[][];
}) {
  if (rows.length === 0) return <EmptyState title="Tidak ada data pada rentang ini" />;
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b-2 border-slate-200 text-xs font-semibold uppercase text-slate-600">
            {headers.map((h) => (
              <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 text-right first:text-left">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-slate-100">
              {row.map((cell, j) => (
                <td key={j} className={`whitespace-nowrap px-3 py-2 ${j === 0 ? "font-medium text-slate-800" : "text-right tabular-nums"}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
