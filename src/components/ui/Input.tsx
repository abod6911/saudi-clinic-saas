import type { InputHTMLAttributes, SelectHTMLAttributes } from "react";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  ltr?: boolean;
}

export function Input({
  label,
  error,
  ltr = false,
  id,
  className = "",
  ...props
}: InputProps) {
  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={id}
          className="mb-1.5 block text-xs font-semibold text-slate-700"
        >
          {label}
        </label>
      )}
      <input
        id={id}
        dir={ltr ? "ltr" : props.dir}
        className={`min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base text-slate-900 placeholder:text-slate-400 transition-colors focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 focus:outline-none sm:min-h-[40px] sm:text-sm ${
          ltr ? "ltr-field text-left" : ""
        } ${error ? "border-rose-400 focus:border-rose-600 focus:ring-rose-600/15" : ""} ${className}`}
        {...props}
      />
      {error && <p className="mt-1 text-xs font-medium text-rose-700">{error}</p>}
    </div>
  );
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
}

export function Select({
  label,
  error,
  id,
  className = "",
  children,
  ...props
}: SelectProps) {
  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={id}
          className="mb-1.5 block text-xs font-semibold text-slate-700"
        >
          {label}
        </label>
      )}
      <select
        id={id}
        className={`min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base text-slate-900 transition-colors focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 focus:outline-none sm:min-h-[40px] sm:text-sm ${
          error ? "border-rose-400 focus:border-rose-600" : ""
        } ${className}`}
        {...props}
      >
        {children}
      </select>
      {error && <p className="mt-1 text-xs font-medium text-rose-700">{error}</p>}
    </div>
  );
}
