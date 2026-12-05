"use client";

import Link from "next/link";
import { ArrowRight, Printer } from "lucide-react";

interface PrintInvoiceToolbarProps {
  backHref: string;
}

export function PrintInvoiceToolbar({ backHref }: PrintInvoiceToolbarProps) {
  return (
    <div className="mx-auto mb-6 flex max-w-[210mm] items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs print:hidden">
      <Link
        href={backHref}
        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
      >
        <ArrowRight className="h-4 w-4" />
        العودة إلى الفوترة والباقات
      </Link>

      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
      >
        <Printer className="h-4 w-4" />
        طباعة الفاتورة الضريبية / PDF
      </button>
    </div>
  );
}
