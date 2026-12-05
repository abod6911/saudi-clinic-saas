import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ShieldOff } from "lucide-react";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { PrintPrescriptionActions } from "@/components/emr/PrintPrescriptionActions";
import { loadClinicWorkspaceContext } from "@/lib/clinic/loader";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import { SPECIALTY_META } from "@/lib/modules/registry";
import { decryptNullableClinicalText } from "@/lib/security/crypto";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { EmrPrescriptionItem } from "@/types/database";

export const dynamic = "force-dynamic";

interface PrintPrescriptionPageProps {
  params: Promise<{ slug: string; prescriptionId: string }>;
  searchParams: Promise<{ as?: string }>;
}

export default async function PrintPrescriptionPage({
  params,
  searchParams,
}: PrintPrescriptionPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { slug, prescriptionId } = await params;
  const { as: previewAs } = await searchParams;
  const workspace = await loadClinicWorkspaceContext(slug, previewAs);

  if (!workspace) {
    notFound();
  }

  const { clinic, effectiveModules, effectiveViewRole, isSuperAdmin } =
    workspace;
  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";

  // Strict Layer 2 guard: rejects receptionist and disabled smart_emr with 403 UI
  const guard = evaluateModuleAccess({
    moduleKey: "smart_emr",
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
  const { data: rx } = await supabase
    .from("emr_prescriptions")
    .select(
      "id, prescription_number, items, notes_encrypted, sent_via_whatsapp_at, created_at, patient_id, patient:patients(full_name, phone, national_id, gender), doctor:doctors(full_name, specialty)"
    )
    .eq("id", prescriptionId)
    .eq("clinic_id", clinic.id)
    .maybeSingle();

  if (!rx) {
    notFound();
  }

  const rawPatient = rx.patient as
    | {
        full_name: string;
        phone: string;
        national_id: string | null;
        gender: string;
      }
    | Array<{
        full_name: string;
        phone: string;
        national_id: string | null;
        gender: string;
      }>
    | null;
  const rawDoctor = rx.doctor as
    | { full_name: string; specialty: string }
    | Array<{ full_name: string; specialty: string }>
    | null;

  const patient = Array.isArray(rawPatient) ? rawPatient[0] : rawPatient;
  const doctor = Array.isArray(rawDoctor) ? rawDoctor[0] : rawDoctor;
  const items = (rx.items ?? []) as EmrPrescriptionItem[];

  let notesPlain = "";
  try {
    notesPlain = decryptNullableClinicalText(
      rx.notes_encrypted as string | null
    );
  } catch {
    notesPlain = "";
  }

  const formattedDate = new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(rx.created_at as string));

  const backHref = `/clinic/${clinic.slug}/modules/smart_emr${
    querySuffix
      ? `${querySuffix}&patientId=${rx.patient_id as string}`
      : `?patientId=${rx.patient_id as string}`
  }`;

  return (
    <main className="min-h-screen bg-slate-100 p-4 sm:p-8 print:bg-white print:p-0">
      <PrintPrescriptionActions
        clinicId={clinic.id}
        clinicSlug={clinic.slug}
        prescriptionId={rx.id as string}
        backHref={backHref}
        sentViaWhatsappAt={(rx.sent_via_whatsapp_at as string | null) ?? null}
      />

      {/* Crisp A4 Clinical Letterhead Sheet */}
      <article className="mx-auto min-h-[297mm] w-full max-w-[210mm] rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:p-12 print:min-h-0 print:rounded-none print:border-0 print:p-8 print:shadow-none">
        {/* Letterhead Header */}
        <header className="flex items-start justify-between border-b-2 border-teal-700 pb-6">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900">
              {clinic.name}
            </h1>
            <p className="mt-1 text-sm font-medium text-teal-800">
              {SPECIALTY_META[clinic.specialty].labelAr}
            </p>
          </div>

          <div className="text-end">
            <p className="text-xs font-bold text-slate-500">وصفة طبية إلكترونية</p>
            <p className="ltr-field mt-1 font-mono text-base font-black text-teal-800">
              {rx.prescription_number as string}
            </p>
            <p className="mt-1 text-xs text-slate-600">{formattedDate}</p>
          </div>
        </header>

        {/* Patient & Doctor Metadata */}
        <section className="mt-6 grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs print:bg-slate-50">
          <div className="space-y-1.5">
            <p>
              <span className="font-semibold text-slate-500">اسم المريض: </span>
              <strong className="text-slate-900">
                {patient?.full_name ?? "—"}
              </strong>
            </p>
            <p>
              <span className="font-semibold text-slate-500">رقم الجوال: </span>
              <span className="ltr-field font-mono font-semibold text-slate-800">
                {patient?.phone ?? "—"}
              </span>
            </p>
            {patient?.national_id && (
              <p>
                <span className="font-semibold text-slate-500">
                  الهوية / الإقامة:{" "}
                </span>
                <span className="ltr-field font-mono font-semibold text-slate-800">
                  {patient.national_id}
                </span>
              </p>
            )}
          </div>

          <div className="space-y-1.5 text-end">
            <p>
              <span className="font-semibold text-slate-500">الطبيب المعالج: </span>
              <strong className="text-slate-900">
                د. {doctor?.full_name ?? "—"}
              </strong>
            </p>
            <p>
              <span className="font-semibold text-slate-500">التخصص: </span>
              <span className="text-slate-800">{doctor?.specialty ?? "—"}</span>
            </p>
          </div>
        </section>

        {/* Rx Symbol + Medication Table */}
        <section className="mt-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">
              الأدوية والجرعات الموصوفة
            </h2>
            <span className="ltr-field font-serif text-3xl font-black text-teal-800">
              ℞
            </span>
          </div>

          <table className="w-full border-collapse text-start text-sm">
            <thead>
              <tr className="border-y-2 border-slate-300 bg-slate-50 text-xs font-bold text-slate-700">
                <th className="px-3 py-2.5 text-start">#</th>
                <th className="px-3 py-2.5 text-start">اسم الدواء (Medication)</th>
                <th className="px-3 py-2.5 text-start">الجرعة</th>
                <th className="px-3 py-2.5 text-start">التكرار</th>
                <th className="px-3 py-2.5 text-start">المدة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map((item, index) => (
                <tr key={`${item.drugName}-${index}`}>
                  <td className="px-3 py-3 font-mono text-xs font-bold text-slate-500">
                    {index + 1}
                  </td>
                  <td className="px-3 py-3">
                    <p className="ltr-field text-left font-bold text-slate-900">
                      {item.drugName}
                    </p>
                    {item.instructions && (
                      <p className="mt-1 text-xs text-slate-600">
                        تعليمات: {item.instructions}
                      </p>
                    )}
                  </td>
                  <td className="ltr-field px-3 py-3 text-left text-xs font-semibold text-slate-800">
                    {item.dosage}
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-800">
                    {item.frequency}
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-800">
                    {item.duration}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Additional Clinical Notes */}
        {notesPlain && (
          <section className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <h3 className="text-xs font-bold text-slate-700">
              ملاحظات وتعليمات الطبيب:
            </h3>
            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
              {notesPlain}
            </p>
          </section>
        )}

        {/* Signature Block */}
        <footer className="mt-16 flex items-end justify-between border-t border-slate-200 pt-8 text-xs text-slate-600">
          <div>
            <p className="font-bold text-slate-900">
              توقيع وختم الطبيب المعالج
            </p>
            <p className="mt-1">د. {doctor?.full_name ?? "—"}</p>
            <div className="mt-8 h-px w-48 bg-slate-400" />
          </div>

          <div className="text-end text-[11px] text-slate-500">
            <p>صدرت عبر نظام الملف الطبي الإلكتروني المشفّر</p>
            <p className="ltr-field font-mono">{rx.prescription_number as string}</p>
          </div>
        </footer>
      </article>
    </main>
  );
}
