import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "subtle"
  | "ghost"
  | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Readonly<Record<ButtonVariant, string>> = {
  primary:
    "bg-teal-700 text-white border border-teal-700 hover:bg-teal-800 hover:border-teal-800 shadow-[0_1px_2px_rgba(15,23,42,0.06)]",
  secondary:
    "bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 hover:text-slate-900",
  subtle:
    "bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100/80",
  ghost:
    "bg-transparent text-slate-600 border border-transparent hover:bg-slate-100 hover:text-slate-900",
  danger:
    "bg-rose-700 text-white border border-rose-700 hover:bg-rose-800 hover:border-rose-800",
};

const SIZE_CLASSES: Readonly<Record<ButtonSize, string>> = {
  sm: "min-h-[38px] px-3 py-1.5 text-xs gap-1.5",
  md: "min-h-[44px] sm:min-h-[40px] px-4 py-2 text-sm gap-2",
  lg: "min-h-[48px] px-5 py-2.5 text-sm gap-2",
};

export function Button({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30 disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${fullWidth ? "w-full" : ""} ${className}`}
      {...props}
    />
  );
}
