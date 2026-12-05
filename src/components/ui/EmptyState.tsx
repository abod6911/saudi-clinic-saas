import type { ReactNode } from "react";

export function EmptyState({
  icon,
  title,
  description,
  action,
  className = "",
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center ${className}`}
    >
      {icon && (
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500">
          {icon}
        </div>
      )}
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sublabel,
  icon,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: ReactNode;
  tone?: "neutral" | "teal" | "amber" | "emerald" | "rose";
}) {
  const toneRing = {
    neutral: "border-slate-200 bg-white",
    teal: "border-teal-200/80 bg-teal-50/40",
    amber: "border-amber-200/80 bg-amber-50/40",
    emerald: "border-emerald-200/80 bg-emerald-50/40",
    rose: "border-rose-200/80 bg-rose-50/40",
  }[tone];

  return (
    <div
      className={`rounded-xl border p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${toneRing}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <p className="num-tabular mt-2 text-2xl font-semibold tracking-tight text-slate-900">
        {value}
      </p>
      {sublabel && <p className="mt-1 text-xs text-slate-500">{sublabel}</p>}
    </div>
  );
}
