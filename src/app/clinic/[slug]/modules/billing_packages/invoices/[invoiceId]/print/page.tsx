import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ShieldOff } from "lucide-react";
import { PrintInvoiceToolbar } from "@/components/billing/PrintInvoiceToolbar";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { LocalQrCanvas } from "@/components/queue/LocalQrCanvas";
import {
  formatSar,
  INVOICE_STATUS_META,
  PAYMENT_METHOD_LABELS_AR,
} from "@/lib/billing/math";
import { loadClinicWorkspaceContext } from "@/lib/clinic/loader";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ClinicBillingSettingsRow,
  InvoiceItemRow,
  InvoicePaymentRow,
  InvoiceRow,
} from "@/types/database";

export const dynamic = "force-dynamic";

interface PrintInvoicePageProps {
  params: Promise<{ slug: string; invoiceId: string }>;
  searchParams: Promise<{ as?: string }>;
}

export default async function PrintInvoicePage({
  params,
  searchParams,
}: PrintInvoicePageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { slug, invoiceId } = await params;
  const { as: previewAs } = await searchParams;
  const workspace = await loadClinicWorkspaceContext(slug, previewAs);

  if (!workspace) {
    notFound();
  }

  const { clinic, effectiveModules, effectiveViewRole, isSuperAdmin } =
    workspace;
  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";

  // Strict Layer 2 guard: doctor is denied 403; disabled billing_packages is denied 403
  const guard = evaluateModuleAccess({
    moduleKey: "billing_packages",
    effectiveModules,
    role: effectiveViewRole,
  });

  if (!guard.allowed) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <ShieldOff className="mx-auto h-10 w-10 text-rose-600" />
          <p className="ltr-field mt-3 text-xs font-bold text-rose-600 uppercase">
            HTTP 403 • {guard.reason.toUpperCase()}
          </p>
          <h1 className="mt-2 text-lg font-bold text-slate-900">
            {guard.messageAr}
          </h1>
          <Link
            href={`/clinic/${clinic.slug}${querySuffix}`}
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white"
          >
            <ArrowRight className="h-4 w-4" />
            العودة إلى العيادة
          </Link>
        </div>
      </main>
    );
  }

  const supabase = await createSupabaseServerClient();
  const [invoiceRes, itemsRes, paymentsRes, settingsRes] = await Promise.all([
    supabase
      .from("invoices")
      .select(
        "*, patient:patients(full_name, phone, national_id), doctor:doctors(full_name, specialty)"
      )
      .eq("id", invoiceId)
      .eq("clinic_id", clinic.id)
      .maybeSingle(),
    supabase
      .from("invoice_items")
      .select("*")
      .eq("invoice_id", invoiceId)
      .eq("clinic_id", clinic.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("invoice_payments")
      .select("*")
      .eq("invoice_id", invoiceId)
      .eq("clinic_id", clinic.id)
      .order("paid_at", { ascending: true }),
    supabase
      .from("clinic_billing_settings")
      .select("*")
      .eq("clinic_id", clinic.id)
      .maybeSingle(),
  ]);

  if (!invoiceRes.data) {
    notFound();
  }

  const invoice = invoiceRes.data as InvoiceRow & {
    patient:
      | { full_name: string; phone: string; national_id: string | null }
      | Array<{ full_name: string; phone: string; national_id: string | null }>
      | null;
    doctor:
      | { full_name: string; specialty: string }
      | Array<{ full_name: string; specialty: string }>
      | null;
  };
  const patient = Array.isArray(invoice.patient)
    ? invoice.patient[0]
    : invoice.patient;
  const doctor = Array.isArray(invoice.doctor)
    ? invoice.doctor[0]
    : invoice.doctor;
  const items = (itemsRes.data ?? []) as InvoiceItemRow[];
  const payments = (paymentsRes.data ?? []) as InvoicePaymentRow[];
  const settings = (settingsRes.data ?? null) as ClinicBillingSettingsRow | null;

  const isCreditNote = invoice.invoice_type === "credit_note";
  const remainingHalala = Math.max(0, invoice.total_halala - invoice.paid_halala);
  const statusMeta = INVOICE_STATUS_META[invoice.status];
  const issuedDateFormatted = new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(invoice.issued_at));

  const backHref = `/clinic/${clinic.slug}/modules/billing_packages${querySuffix}`;

  return (
    <main className="min-h-screen bg-slate-100 p-4 sm:p-8 print:bg-white print:p-0">
      <PrintInvoiceToolbar backHref={backHref} />

      <article className="mx-auto min-h-[297mm] w-full max-w-[210mm] rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:p-10 print:min-h-0 print:rounded-none print:border-0 print:p-6 print:shadow-none">
        {/* Header + Local ZATCA Phase 1 QR */}
        <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-teal-700 pb-6">
          <div className="space-y-1">
            <span
              className={`inline-block rounded-full px-3 py-1 text-xs font-extrabold ${
                isCreditNote
                  ? "bg-rose-100 text-rose-900"
                  : "bg-teal-50 text-teal-900 ring-1 ring-teal-200"
              }`}
            >
              {isCreditNote
                ? "إشعار دائن ضريبي • Tax Credit Note"
                : "فاتورة ضريبية مبسطة • Simplified Tax Invoice"}
            </span>
            <h1 className="pt-1 text-2xl font-extrabold text-slate-900">
              {settings?.legal_name_ar || clinic.name}
            </h1>
            {settings?.legal_name_en && (
              <p className="ltr-field text-left text-xs font-semibold text-slate-500">
                {settings.legal_name_en}
              </p>
            )}
            <div className="pt-1 text-xs text-slate-600 space-y-0.5">
              <p>
                الرقم الضريبي (VAT):{" "}
                <span className="ltr-field font-mono font-bold text-slate-900">
                  {settings?.vat_number ?? "300000000000003 (تجريبي)"}
                </span>
              </p>
              {settings?.commercial_registration && (
                <p>
                  السجل التجاري (CR):{" "}
                  <span className="ltr-field font-mono">
                    {settings.commercial_registration}
                  </span>
                </p>
              )}
              {settings?.address_ar && <p>{settings.address_ar}</p>}
            </div>
          </div>

          {/* Local ZATCA Phase 1 TLV QR Code */}
          <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <LocalQrCanvas value={invoice.zatca_qr_base64} size={136} />
            <span className="mt-1.5 text-[10px] font-bold text-slate-600">
              ZATCA Phase 1 TLV QR
            </span>
          </div>
        </header>

        {/* Invoice & Patient Metadata */}
        <section className="mt-6 grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs">
          <div className="space-y-1.5">
            <p>
              <span className="text-slate-500">رقم المستند: </span>
              <strong className="ltr-field font-mono text-slate-900">
                {invoice.invoice_number}
              </strong>
            </p>
            <p>
              <span className="text-slate-500">تاريخ الإصدار: </span>
              <strong className="text-slate-900">{issuedDateFormatted}</strong>
            </p>
            <p>
              <span className="text-slate-500">الحالة: </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusMeta.badgeClass}`}
              >
                {statusMeta.labelAr}
              </span>
            </p>
          </div>

          <div className="space-y-1.5 text-end">
            <p>
              <span className="text-slate-500">المريض: </span>
              <strong className="text-slate-900">
                {patient?.full_name ?? "—"}
              </strong>
            </p>
            <p>
              <span className="text-slate-500">الجوال: </span>
              <span className="ltr-field font-mono text-slate-800">
                {patient?.phone ?? "—"}
              </span>
            </p>
            {doctor && (
              <p>
                <span className="text-slate-500">الطبيب: </span>
                <strong className="text-slate-900">د. {doctor.full_name}</strong>
              </p>
            )}
          </div>
        </section>

        {/* Line Items Table */}
        <section className="mt-6">
          <table className="w-full border-collapse text-start text-xs">
            <thead>
              <tr className="border-y-2 border-slate-300 bg-slate-50 font-bold text-slate-700">
                <th className="px-3 py-2.5 text-start">البيان / الخدمة</th>
                <th className="px-3 py-2.5 text-center">الكمية</th>
                <th className="px-3 py-2.5 text-end">سعر الوحدة</th>
                <th className="px-3 py-2.5 text-end">الضريبة ({invoice.vat_rate}%)</th>
                <th className="px-3 py-2.5 text-end">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-3 font-semibold text-slate-900">
                    {item.description_ar}
                  </td>
                  <td className="px-3 py-3 text-center font-mono">
                    {item.quantity}
                  </td>
                  <td className="ltr-field px-3 py-3 text-end font-mono">
                    {formatSar(item.unit_price_halala)}
                  </td>
                  <td className="ltr-field px-3 py-3 text-end font-mono text-slate-600">
                    {formatSar(item.line_vat_halala)}
                  </td>
                  <td className="ltr-field px-3 py-3 text-end font-mono font-bold text-slate-900">
                    {formatSar(item.line_total_halala)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Financial Summary */}
        <section className="mt-6 flex flex-col items-end">
          <div className="w-full max-w-xs space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-600">المجموع قبل الضريبة:</span>
              <span className="ltr-field font-mono font-semibold">
                {formatSar(invoice.subtotal_halala)}
              </span>
            </div>
            {invoice.discount_halala > 0 && (
              <div className="flex justify-between text-rose-700">
                <span>الخصم:</span>
                <span className="ltr-field font-mono font-semibold">
                  -{formatSar(invoice.discount_halala)}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-slate-600">
                ضريبة القيمة المضافة ({invoice.vat_rate}%):
              </span>
              <span className="ltr-field font-mono font-semibold">
                {formatSar(invoice.vat_halala)}
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-300 pt-2 text-sm font-black text-slate-900">
              <span>الإجمالي شامل الضريبة:</span>
              <span className="ltr-field font-mono">
                {formatSar(invoice.total_halala)}
              </span>
            </div>
            {!isCreditNote && (
              <>
                <div className="flex justify-between text-emerald-800">
                  <span>المدفوع:</span>
                  <span className="ltr-field font-mono font-bold">
                    {formatSar(invoice.paid_halala)}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-slate-900">
                  <span>المتبقي:</span>
                  <span className="ltr-field font-mono">
                    {formatSar(remainingHalala)}
                  </span>
                </div>
              </>
            )}
          </div>
        </section>

        {/* Payment History */}
        {payments.length > 0 && (
          <section className="mt-6 rounded-xl border border-slate-200 p-4 text-xs">
            <h2 className="mb-2 font-bold text-slate-800">سجل الدفعات المستلمة</h2>
            <ul className="space-y-1.5">
              {payments.map((pay) => (
                <li
                  key={pay.id}
                  className="flex items-center justify-between border-b border-slate-100 pb-1.5 last:border-0 last:pb-0"
                >
                  <span>
                    {PAYMENT_METHOD_LABELS_AR[pay.payment_method]}
                    {pay.reference_no ? ` (مرجع: ${pay.reference_no})` : ""}
                  </span>
                  <span className="ltr-field font-mono font-bold text-emerald-800">
                    {formatSar(pay.amount_halala)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {invoice.notes && (
          <p className="mt-5 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
            <strong>ملاحظات:</strong> {invoice.notes}
          </p>
        )}

        <footer className="mt-10 border-t border-slate-200 pt-4 text-center text-[11px] text-slate-500">
          فاتورة صادرة إلكترونياً ومتوافقة مع متطلبات المرحلة الأولى لهيئة الزكاة
          والضريبة والجمارك (ZATCA Phase 1)
        </footer>
      </article>
    </main>
  );
}
