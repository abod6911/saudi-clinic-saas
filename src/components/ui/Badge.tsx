import type { ReactNode } from "react";

export type BadgeTone =
  | "neutral"
  | "teal"
  | "amber"
  | "orange"
  | "sky"
  | "emerald"
  | "rose";

const TONE_CLASSES: Readonly<Record<BadgeTone, string>> = {
  neutral: "bg-slate-100 text-slate-700 border-slate-200",
  teal: "bg-teal-50 text-teal-800 border-teal-200",
  amber: "bg-amber-50 text-amber-800 border-amber-200",
  orange: "bg-orange-50 text-orange-800 border-orange-200",
  sky: "bg-sky-50 text-sky-800 border-sky-200",
  emerald: "bg-emerald-50 text-emerald-800 border-emerald-200",
  rose: "bg-rose-50 text-rose-800 border-rose-200",
};

const DOT_CLASSES: Readonly<Record<BadgeTone, string>> = {
  neutral: "bg-slate-400",
  teal: "bg-teal-600",
  amber: "bg-amber-500",
  orange: "bg-orange-500",
  sky: "bg-sky-500",
  emerald: "bg-emerald-500",
  rose: "bg-rose-600",
};

export interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}

export function Badge({
  tone = "neutral",
  dot = false,
  className = "",
  children,
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONE_CLASSES[tone]} ${className}`}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASSES[tone]}`}
        />
      )}
      {children}
    </span>
  );
}
