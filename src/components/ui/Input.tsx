"use client";

import {
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
} from "react";

export interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}

export function Field({ label, hint, error, required, children }: FieldProps) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold text-slate-700">
        {label} {required && <span className="text-red-600">*</span>}
      </span>
      {children}
      {hint && !error && <span className="mt-1 block text-[11px] text-slate-500">{hint}</span>}
      {error && <span className="mt-1 block text-[11px] font-medium text-red-600">{error}</span>}
    </label>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, required, className = "", id, ...rest },
  ref
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const input = (
    <input
      ref={ref}
      id={inputId}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined}
      required={required}
      className={[
        "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900",
        "placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100",
        "disabled:bg-slate-100 disabled:text-slate-500",
        error ? "border-red-500" : "",
        className,
      ].join(" ")}
      {...rest}
    />
  );
  if (!label) return input;
  return (
    <div className="min-w-0">
      <label htmlFor={inputId} className="mb-1 block text-xs font-semibold text-slate-700">
        {label} {required && <span className="text-red-600">*</span>}
      </label>
      {input}
      {hint && <p id={`${inputId}-hint`} className="mt-1 text-[11px] text-slate-500">{hint}</p>}
      {error && <p id={`${inputId}-error`} className="mt-1 text-[11px] font-medium text-red-600">{error}</p>}
    </div>
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hint, error, required, className = "", children, id, ...rest },
  ref
) {
  const autoId = useId();
  const selectId = id ?? autoId;
  const select = (
    <select
      ref={ref}
      id={selectId}
      aria-invalid={error ? true : undefined}
      required={required}
      className={[
        "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900",
        "focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100",
        "disabled:bg-slate-100 disabled:text-slate-500",
        error ? "border-red-500" : "",
        className,
      ].join(" ")}
      {...rest}
    >
      {children}
    </select>
  );
  if (!label) return select;
  return (
    <div className="min-w-0">
      <label htmlFor={selectId} className="mb-1 block text-xs font-semibold text-slate-700">
        {label} {required && <span className="text-red-600">*</span>}
      </label>
      {select}
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
      {error && <p className="mt-1 text-[11px] font-medium text-red-600">{error}</p>}
    </div>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, className = "", id, required, ...rest },
  ref
) {
  const autoId = useId();
  const areaId = id ?? autoId;
  const area = (
    <textarea
      ref={ref}
      id={areaId}
      required={required}
      aria-invalid={error ? true : undefined}
      className={[
        "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm",
        "focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100",
        error ? "border-red-500" : "",
        className,
      ].join(" ")}
      {...rest}
    />
  );
  if (!label) return area;
  return (
    <div>
      <label htmlFor={areaId} className="mb-1 block text-xs font-semibold text-slate-700">{label}</label>
      {area}
      {error && <p className="mt-1 text-[11px] font-medium text-red-600">{error}</p>}
    </div>
  );
});
