"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  FileHeart,
  FilePlus2,
  Image as ImageIcon,
  Loader2,
  Lock,
  MessageSquareText,
  Pill,
  Plus,
  Printer,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  createEmrPrescriptionAction,
  saveEmrEncounterAction,
  sendPrescriptionWhatsappAction,
  signEmrEncounterAction,
  upsertEmrProfileAction,
} from "@/app/clinic/[slug]/modules/smart_emr/actions";
import { DentalChartInteractive } from "@/components/emr/DentalChartInteractive";
import { DermatologyZoneMap } from "@/components/emr/DermatologyZoneMap";
import { EmrMediaVault } from "@/components/emr/EmrMediaVault";
import {
  CLINICAL_PRESETS_BY_SPECIALTY,
  type DentalChartState,
  type DermatologyChartState,
} from "@/lib/emr/charts";
import { SPECIALTY_META } from "@/lib/modules/registry";
import type {
  BloodType,
  ClinicSpecialty,
  DecryptedEmrEncounter,
  DecryptedEmrPatientProfile,
  DecryptedEmrPrescription,
  DoctorRow,
  EmrAttachmentRow,
  EmrPrescriptionItem,
  PatientRow,
} from "@/types/database";

interface SmartEmrModuleClientProps {
  clinicId: string;
  clinicSlug: string;
  clinicSpecialty: ClinicSpecialty;
  querySuffix: string;
  doctors: DoctorRow[];
  recentPatients: PatientRow[];
  selectedPatient: PatientRow | null;
  encryptionReady: boolean;
  decryptionError: string | null;
  profile: DecryptedEmrPatientProfile | null;
  encounters: DecryptedEmrEncounter[];
  prescriptions: DecryptedEmrPrescription[];
  attachments: EmrAttachmentRow[];
}

interface PatientSearchHit {
  id: string;
  full_name: string;
  phone: string;
  phone_last4: string;
}

const BLOOD_TYPES: readonly BloodType[] = [
  "A+",
  "A-",
  "B+",
  "B-",
  "AB+",
  "AB-",
  "O+",
  "O-",
];

function extractDentalState(chartData: Record<string, unknown>): DentalChartState {
  if (
    chartData &&
    typeof chartData.teeth === "object" &&
    chartData.teeth !== null &&
    !Array.isArray(chartData.teeth)
  ) {
    return chartData.teeth as DentalChartState;
  }
  return {};
}

function extractDermatologyState(
  chartData: Record<string, unknown>
): DermatologyChartState {
  if (
    chartData &&
    typeof chartData.zones === "object" &&
    chartData.zones !== null &&
    !Array.isArray(chartData.zones)
  ) {
    return chartData.zones as DermatologyChartState;
  }
  return {};
}

export function SmartEmrModuleClient({
  clinicId,
  clinicSlug,
  clinicSpecialty,
  querySuffix,
  doctors,
  recentPatients,
  selectedPatient,
  encryptionReady,
  decryptionError,
  profile,
  encounters,
  prescriptions,
  attachments,
}: SmartEmrModuleClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [activeTab, setActiveTab] = useState<
    "encounters" | "prescriptions" | "media"
  >("encounters");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    type: "success" | "error";
    text: string;
    previewMessage?: string;
  } | null>(null);

  // Patient selector search
  const [patientQuery, setPatientQuery] = useState("");
  const [patientHits, setPatientHits] = useState<PatientSearchHit[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  // Medical Profile & Alerts editor
  const [showProfileEditor, setShowProfileEditor] = useState(false);
  const [bloodType, setBloodType] = useState<string>(profile?.blood_type ?? "");
  const [allergies, setAllergies] = useState(profile?.allergies ?? "");
  const [chronicConditions, setChronicConditions] = useState(
    profile?.chronic_conditions ?? ""
  );
  const [medicationsHistory, setMedicationsHistory] = useState(
    profile?.medications_history ?? ""
  );

  // Encounter editor state
  const activeDoctors = doctors.filter((d) => d.is_active);
  const [editingEncounterId, setEditingEncounterId] = useState<string | null>(
    null
  );
  const [editingStatus, setEditingStatus] = useState<"draft" | "signed">(
    "draft"
  );
  const [parentEncounterId, setParentEncounterId] = useState<string | null>(
    null
  );
  const [encDoctorId, setEncDoctorId] = useState(activeDoctors[0]?.id ?? "");
  const [specialtyTemplate, setSpecialtyTemplate] =
    useState<ClinicSpecialty>(clinicSpecialty);
  const [chiefComplaint, setChiefComplaint] = useState("");
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [treatmentPlan, setTreatmentPlan] = useState("");
  const [dentalChart, setDentalChart] = useState<DentalChartState>({});
  const [dermChart, setDermChart] = useState<DermatologyChartState>({});

  // Prescription builder state
  const [rxEncounterId, setRxEncounterId] = useState<string>(
    encounters[0]?.id ?? ""
  );
  const [rxDoctorId, setRxDoctorId] = useState<string>(
    activeDoctors[0]?.id ?? ""
  );
  const [rxItems, setRxItems] = useState<EmrPrescriptionItem[]>([
    {
      drugName: "",
      dosage: "",
      frequency: "كل 12 ساعة",
      duration: "5 أيام",
      instructions: "بعد الأكل",
    },
  ]);
  const [rxNotes, setRxNotes] = useState("");

  function buildPatientHref(patientId: string): string {
    const base = `/clinic/${clinicSlug}/modules/smart_emr`;
    return querySuffix
      ? `${base}${querySuffix}&patientId=${patientId}`
      : `${base}?patientId=${patientId}`;
  }

  function buildPrintHref(prescriptionId: string): string {
    return `/clinic/${clinicSlug}/modules/smart_emr/prescriptions/${prescriptionId}/print${querySuffix}`;
  }

  async function runPatientSearch(q: string) {
    setPatientQuery(q);
    if (q.trim().length < 2) {
      setPatientHits([]);
      return;
    }
    setIsSearching(true);
    try {
      const res = await fetch(
        `/api/clinics/${encodeURIComponent(clinicSlug)}/patients/search?q=${encodeURIComponent(q.trim())}&limit=10`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const json = (await res.json()) as { patients?: PatientSearchHit[] };
        setPatientHits(json.patients ?? []);
      }
    } finally {
      setIsSearching(false);
    }
  }

  function startNewEncounter(addendumOfId: string | null = null) {
    setEditingEncounterId(null);
    setEditingStatus("draft");
    setParentEncounterId(addendumOfId);
    setSpecialtyTemplate(clinicSpecialty);
    setChiefComplaint(addendumOfId ? "ملحق طبي (Addendum): " : "");
    setClinicalNotes("");
    setDiagnosis("");
    setTreatmentPlan("");
    setDentalChart({});
    setDermChart({});
    setActiveTab("encounters");
  }

  function loadEncounterIntoEditor(enc: DecryptedEmrEncounter) {
    setEditingEncounterId(enc.id);
    setEditingStatus(enc.status);
    setParentEncounterId(enc.parent_encounter_id);
    setEncDoctorId(enc.doctor_id);
    setSpecialtyTemplate(enc.specialty_template);
    setChiefComplaint(enc.chief_complaint);
    setClinicalNotes(enc.clinical_notes);
    setDiagnosis(enc.diagnosis);
    setTreatmentPlan(enc.treatment_plan);
    setDentalChart(extractDentalState(enc.chart_data));
    setDermChart(extractDermatologyState(enc.chart_data));
    setActiveTab("encounters");
  }

  function handleSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedPatient) return;
    setToast(null);
    setBusyKey("save-profile");
    startTransition(async () => {
      const res = await upsertEmrProfileAction({
        clinicId,
        patientId: selectedPatient.id,
        bloodType: bloodType || null,
        allergies,
        chronicConditions,
        medicationsHistory,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setShowProfileEditor(false);
        router.refresh();
      }
    });
  }

  function handleSaveEncounter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedPatient || !encDoctorId) {
      setToast({ type: "error", text: "يرجى اختيار المريض والطبيب أولاً." });
      return;
    }

    const chartData: Record<string, unknown> =
      specialtyTemplate === "dental"
        ? { type: "dental", teeth: dentalChart }
        : specialtyTemplate === "dermatology_laser"
          ? { type: "dermatology_laser", zones: dermChart }
          : { type: specialtyTemplate };

    setToast(null);
    setBusyKey("save-encounter");
    startTransition(async () => {
      const res = await saveEmrEncounterAction({
        clinicId,
        encounterId: editingEncounterId,
        patientId: selectedPatient.id,
        doctorId: encDoctorId,
        appointmentId: null,
        parentEncounterId,
        specialtyTemplate,
        chiefComplaint,
        clinicalNotes,
        diagnosis,
        treatmentPlan,
        chartData,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok && res.data?.encounterId) {
        setEditingEncounterId(res.data.encounterId);
        setRxEncounterId(res.data.encounterId);
        router.refresh();
      }
    });
  }

  function handleSignEncounter(encounterId: string) {
    setToast(null);
    setBusyKey(`sign:${encounterId}`);
    startTransition(async () => {
      const res = await signEmrEncounterAction({ clinicId, encounterId });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        if (editingEncounterId === encounterId) {
          setEditingStatus("signed");
        }
        router.refresh();
      }
    });
  }

  function handleCreatePrescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedPatient) return;
    const targetEncId = rxEncounterId || encounters[0]?.id;
    if (!targetEncId) {
      setToast({
        type: "error",
        text: "يرجى حفظ كشف طبي واحد على الأقل قبل إصدار الوصفة.",
      });
      return;
    }

    setToast(null);
    setBusyKey("create-rx");
    startTransition(async () => {
      const res = await createEmrPrescriptionAction({
        clinicId,
        encounterId: targetEncId,
        patientId: selectedPatient.id,
        doctorId: rxDoctorId || activeDoctors[0]?.id || "",
        items: rxItems,
        notes: rxNotes,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setRxItems([
          {
            drugName: "",
            dosage: "",
            frequency: "كل 12 ساعة",
            duration: "5 أيام",
            instructions: "بعد الأكل",
          },
        ]);
        setRxNotes("");
        router.refresh();
      }
    });
  }

  function handleSendRxWhatsapp(prescriptionId: string) {
    setToast(null);
    setBusyKey(`rx-wa:${prescriptionId}`);
    startTransition(async () => {
      const res = await sendPrescriptionWhatsappAction({
        clinicId,
        prescriptionId,
      });
      setBusyKey(null);
      setToast({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
        previewMessage: res.data?.previewMessage,
      });
      if (res.ok) router.refresh();
    });
  }

  const isLocked = editingStatus === "signed";
  const presets = CLINICAL_PRESETS_BY_SPECIALTY[specialtyTemplate];

  return (
    <div className="space-y-5">
      {/* Encryption Key Configuration Guard Banner */}
      {(!encryptionReady || decryptionError) && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-bold">
                تنبيه تشفير الملف الطبي (AES-256-GCM Fail-Closed)
              </p>
              <p className="mt-1">
                {decryptionError ??
                  "مفتاح EMR_ENCRYPTION_KEY غير مضبوط. قم بتوليده عبر الأمر `openssl rand -hex 32` وإضافته إلى `.env.local` لتفعيل التشفير السريري."}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Feedback Toast */}
      {toast && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
            toast.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {toast.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-600" />
              )}
              <span>{toast.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="opacity-70 hover:opacity-100"
            >
              إغلاق
            </button>
          </div>
          {toast.previewMessage && (
            <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-emerald-200 bg-white p-3 font-[family-name:var(--font-arabic)] text-xs font-normal text-slate-800">
              {toast.previewMessage}
            </pre>
          )}
        </div>
      )}

      {/* Header & Patient Selector */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
              <FileHeart className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">
                  الملف الطبي الذكي المشفّر (Smart EMR)
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-200">
                  <ShieldCheck className="h-3 w-3" />
                  AES-256-GCM • محصور بالأطباء
                </span>
              </div>
              <p className="text-xs text-slate-500">
                توثيق سريري مشفّر • مخطط الأسنان FDI وخريطة الجلدية والليزر •
                تقفيل الكشف بملحق طبي • صور مشفّرة بصلاحية دقيقتين
              </p>
            </div>
          </div>

          {/* Patient Search Input */}
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={patientQuery}
              onChange={(e) => void runPatientSearch(e.target.value)}
              placeholder="اختر مريضاً (الاسم أو آخر 4 أرقام)..."
              className="w-full rounded-xl border border-slate-300 bg-white py-2 ps-9 pe-3 text-xs focus:border-teal-600 focus:outline-none"
            />
            {patientQuery.trim().length >= 2 && (
              <div className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
                {isSearching ? (
                  <p className="p-2 text-center text-xs text-slate-500">
                    جارٍ البحث...
                  </p>
                ) : patientHits.length === 0 ? (
                  <p className="p-2 text-center text-xs text-slate-500">
                    لا توجد نتائج مطابقة
                  </p>
                ) : (
                  patientHits.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => {
                        setPatientQuery("");
                        setPatientHits([]);
                        router.push(buildPatientHref(hit.id));
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs hover:bg-teal-50"
                    >
                      <span className="font-bold text-slate-900">
                        {hit.full_name}
                      </span>
                      <span className="ltr-field font-mono text-slate-500">
                        {hit.phone_last4}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Quick Recent Patients Switcher */}
        {recentPatients.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
            <span className="text-[11px] font-semibold text-slate-400">
              ملفات حديثة:
            </span>
            {recentPatients.slice(0, 8).map((p) => {
              const isCurrent = selectedPatient?.id === p.id;
              return (
                <Link
                  key={p.id}
                  href={buildPatientHref(p.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    isCurrent
                      ? "bg-teal-700 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {p.full_name}
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {!selectedPatient ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">
          اختر مريضاً من شريط البحث أعلاه أو أضف مريضاً من{" "}
          <Link
            href={`/clinic/${clinicSlug}/patients${querySuffix}`}
            className="font-bold text-teal-700 underline"
          >
            سجل المرضى
          </Link>{" "}
          لفتح الملف الطبي الإلكتروني.
        </section>
      ) : (
        <>
          {/* PROMINENT MEDICAL ALERTS / ALLERGIES BANNER */}
          <section
            className={`rounded-2xl border p-4 shadow-xs ${
              profile?.allergies
                ? "border-rose-300 bg-rose-50"
                : "border-slate-200 bg-white"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    profile?.allergies
                      ? "bg-rose-600 text-white"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      {selectedPatient.full_name}
                    </h3>
                    <span className="ltr-field rounded bg-white/80 px-2 py-0.5 font-mono text-xs text-slate-600 ring-1 ring-slate-200">
                      {selectedPatient.phone}
                    </span>
                    {profile?.blood_type && (
                      <span className="ltr-field rounded-full bg-rose-600 px-2.5 py-0.5 font-mono text-xs font-black text-white">
                        {profile.blood_type}
                      </span>
                    )}
                  </div>

                  {profile?.allergies ? (
                    <p className="mt-1 text-xs font-extrabold text-rose-800">
                      تنبيه حساسية دوائية/طبية: {profile.allergies}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500">
                      لا توجد حساسيات طبية مسجلة حتى الآن.
                    </p>
                  )}

                  {(profile?.chronic_conditions ||
                    profile?.medications_history) && (
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-700">
                      {profile.chronic_conditions && (
                        <span>
                          <strong>أمراض مزمنة:</strong>{" "}
                          {profile.chronic_conditions}
                        </span>
                      )}
                      {profile.medications_history && (
                        <span>
                          <strong>أدوية حالية:</strong>{" "}
                          {profile.medications_history}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowProfileEditor((v) => !v)}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                {showProfileEditor
                  ? "إخفاء التاريخ الطبي"
                  : "تعديل الحساسية والتاريخ الطبي"}
              </button>
            </div>

            {showProfileEditor && (
              <form
                onSubmit={handleSaveProfile}
                className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2"
              >
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    فصيلة الدم
                  </label>
                  <select
                    dir="ltr"
                    value={bloodType}
                    onChange={(e) => setBloodType(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-left text-xs"
                  >
                    <option value="">غير محددة</option>
                    {BLOOD_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {bt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-rose-700">
                    الحساسية الدوائية / الطبية (تُشفّر AES-256-GCM)
                  </label>
                  <input
                    type="text"
                    value={allergies}
                    onChange={(e) => setAllergies(e.target.value)}
                    placeholder="مثال: Penicillin, Lidocaine, Latex"
                    className="w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الأمراض المزمنة (مشفّر)
                  </label>
                  <input
                    type="text"
                    value={chronicConditions}
                    onChange={(e) => setChronicConditions(e.target.value)}
                    placeholder="مثال: Diabetes Type 2, Hypertension"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الأدوية المستخدمة حالياً (مشفّر)
                  </label>
                  <input
                    type="text"
                    value={medicationsHistory}
                    onChange={(e) => setMedicationsHistory(e.target.value)}
                    placeholder="مثال: Aspirin 81mg, Metformin"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>

                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={isPending && busyKey === "save-profile"}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {isPending && busyKey === "save-profile" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    حفظ وتشفير الملف الأساسي
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Module Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setActiveTab("encounters")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
                  activeTab === "encounters"
                    ? "bg-teal-700 text-white"
                    : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <FileHeart className="h-4 w-4" />
                الكشوفات والمخططات ({encounters.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("prescriptions")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
                  activeTab === "prescriptions"
                    ? "bg-teal-700 text-white"
                    : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Pill className="h-4 w-4" />
                الوصفات الطبية ({prescriptions.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("media")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
                  activeTab === "media"
                    ? "bg-teal-700 text-white"
                    : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <ImageIcon className="h-4 w-4" />
                الصور والأشعة ({attachments.length})
              </button>
            </div>

            {activeTab === "encounters" && (
              <button
                type="button"
                onClick={() => startNewEncounter(null)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
              >
                <FilePlus2 className="h-4 w-4" />
                كشف طبي جديد
              </button>
            )}
          </div>

          {/* TAB 1: ENCOUNTERS & SPECIALTY CHARTS */}
          {activeTab === "encounters" && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Encounter Timeline Column (4 cols) */}
              <aside className="space-y-3 lg:col-span-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <h3 className="mb-3 text-sm font-bold text-slate-900">
                    سجل الكشوفات ({encounters.length})
                  </h3>

                  {encounters.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center text-xs text-slate-500">
                      لا توجد كشوفات طبية مسجلة لهذا المريض بعد.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {encounters.map((enc) => {
                        const isSelected = editingEncounterId === enc.id;
                        return (
                          <li key={enc.id}>
                            <button
                              type="button"
                              onClick={() => loadEncounterIntoEditor(enc)}
                              className={`w-full rounded-xl border p-3 text-start transition ${
                                isSelected
                                  ? "border-teal-600 bg-teal-50/70 ring-1 ring-teal-600/30"
                                  : "border-slate-200 bg-white hover:bg-slate-50"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    enc.status === "signed"
                                      ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                                      : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                                  }`}
                                >
                                  {enc.status === "signed" && (
                                    <Lock className="h-2.5 w-2.5" />
                                  )}
                                  {enc.status === "signed"
                                    ? "معتمد ومقفول"
                                    : "مسودة"}
                                </span>
                                <span className="ltr-field font-mono text-[10px] text-slate-400">
                                  {new Date(enc.created_at).toLocaleDateString(
                                    "en-GB"
                                  )}
                                </span>
                              </div>
                              <p className="mt-1.5 line-clamp-2 text-xs font-bold text-slate-900">
                                {enc.chief_complaint}
                              </p>
                              <p className="mt-1 text-[11px] text-slate-500">
                                د. {enc.doctor_name}
                                {enc.parent_encounter_id && " • ملحق طبي"}
                              </p>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </aside>

              {/* Clinical Editor & Specialty Chart (8 cols) */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-8">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {editingEncounterId
                        ? isLocked
                          ? "كشف طبي معتمد ومقفول (للقراءة فقط)"
                          : "تعديل مسودة الكشف الطبي"
                        : parentEncounterId
                          ? "إنشاء ملحق طبي (Addendum)"
                          : "توثيق كشف طبي جديد"}
                    </h3>
                    <p className="text-xs text-slate-500">
                      تُشفّر جميع الحقول السريرية النصية بـ AES-256-GCM قبل
                      تخزينها في قاعدة البيانات.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {editingEncounterId && !isLocked && (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleSignEncounter(editingEncounterId)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
                      >
                        {isPending &&
                        busyKey === `sign:${editingEncounterId}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Lock className="h-3.5 w-3.5" />
                        )}
                        اعتماد وتقفيل الكشف (Sign & Lock)
                      </button>
                    )}

                    {editingEncounterId && isLocked && (
                      <button
                        type="button"
                        onClick={() => startNewEncounter(editingEncounterId)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-800"
                      >
                        <FilePlus2 className="h-3.5 w-3.5" />
                        إضافة ملحق طبي (Addendum)
                      </button>
                    )}
                  </div>
                </div>

                {/* Fast 1-Click Manual Clinical Presets Bar */}
                {!isLocked && presets.length > 0 && (
                  <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-teal-100 bg-teal-50/50 p-3">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800">
                      <Sparkles className="h-3.5 w-3.5" />
                      قوالب توثيق سريعة:
                    </span>
                    {presets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setChiefComplaint(preset.chiefComplaint);
                          setDiagnosis(preset.diagnosis);
                          setTreatmentPlan(preset.treatmentPlan);
                          setClinicalNotes(preset.clinicalNotes);
                        }}
                        className="rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100"
                      >
                        {preset.labelAr}
                      </button>
                    ))}
                  </div>
                )}

                <form onSubmit={handleSaveEncounter} className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        الطبيب المعالج *
                      </label>
                      <select
                        disabled={isLocked}
                        value={encDoctorId}
                        onChange={(e) => setEncDoctorId(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:bg-slate-50"
                      >
                        {activeDoctors.map((doc) => (
                          <option key={doc.id} value={doc.id}>
                            د. {doc.full_name} — {doc.specialty}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        قالب التخصص والمخطط التفاعلي
                      </label>
                      <select
                        disabled={isLocked}
                        value={specialtyTemplate}
                        onChange={(e) =>
                          setSpecialtyTemplate(
                            e.target.value as ClinicSpecialty
                          )
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:bg-slate-50"
                      >
                        {(
                          Object.keys(SPECIALTY_META) as ClinicSpecialty[]
                        ).map((spec) => (
                          <option key={spec} value={spec}>
                            {SPECIALTY_META[spec].labelAr}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Interactive Specialty Chart */}
                  {specialtyTemplate === "dental" && (
                    <DentalChartInteractive
                      value={dentalChart}
                      onChange={setDentalChart}
                      readOnly={isLocked}
                    />
                  )}

                  {specialtyTemplate === "dermatology_laser" && (
                    <DermatologyZoneMap
                      value={dermChart}
                      onChange={setDermChart}
                      readOnly={isLocked}
                    />
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      الشكوى الرئيسية (Chief Complaint) *
                    </label>
                    <input
                      type="text"
                      required
                      readOnly={isLocked}
                      value={chiefComplaint}
                      onChange={(e) => setChiefComplaint(e.target.value)}
                      placeholder="وصف شكوى المريض..."
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        التشخيص السريري (Diagnosis)
                      </label>
                      <textarea
                        rows={3}
                        readOnly={isLocked}
                        value={diagnosis}
                        onChange={(e) => setDiagnosis(e.target.value)}
                        placeholder="Diagnosis / ICD note..."
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        خطة العلاج (Treatment Plan)
                      </label>
                      <textarea
                        rows={3}
                        readOnly={isLocked}
                        value={treatmentPlan}
                        onChange={(e) => setTreatmentPlan(e.target.value)}
                        placeholder="خطة الإجراءات والمتابعة..."
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      الملاحظات السريرية التفصيلية (Clinical Notes)
                    </label>
                    <textarea
                      rows={4}
                      readOnly={isLocked}
                      value={clinicalNotes}
                      onChange={(e) => setClinicalNotes(e.target.value)}
                      placeholder="تفاصيل الفحص والإجراء الطبي..."
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
                    />
                  </div>

                  {!isLocked && (
                    <div className="flex items-center justify-end gap-2.5 pt-2">
                      <button
                        type="submit"
                        disabled={
                          isPending ||
                          !encryptionReady ||
                          busyKey === "save-encounter"
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
                      >
                        {isPending && busyKey === "save-encounter" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Save className="h-4 w-4" />
                        )}
                        {editingEncounterId
                          ? "حفظ التعديلات في المسودة"
                          : "حفظ وتشفير مسودة الكشف"}
                      </button>
                    </div>
                  )}
                </form>
              </section>
            </div>
          )}

          {/* TAB 2: PRESCRIPTIONS BUILDER */}
          {activeTab === "prescriptions" && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
                <h3 className="text-base font-bold text-slate-900">
                  إصدار وصفة طبية جديدة
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  أدخل الأدوية يدوياً وفق تقييم الطبيب المعالج ثم اطبعها بصيغة A4
                  أو أرسل ملخصها لواتساب المريض.
                </p>

                <form
                  onSubmit={handleCreatePrescription}
                  className="mt-4 space-y-4"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        الكشف المرتبط *
                      </label>
                      <select
                        value={rxEncounterId || encounters[0]?.id || ""}
                        onChange={(e) => setRxEncounterId(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      >
                        {encounters.length === 0 ? (
                          <option value="">
                            احفظ كشفاً طبياً أولاً لربط الوصفة
                          </option>
                        ) : (
                          encounters.map((enc) => (
                            <option key={enc.id} value={enc.id}>
                              {new Date(enc.created_at).toLocaleDateString(
                                "en-GB"
                              )}{" "}
                              — {enc.chief_complaint.slice(0, 35)}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        الطبيب الموقّع *
                      </label>
                      <select
                        value={rxDoctorId}
                        onChange={(e) => setRxDoctorId(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      >
                        {activeDoctors.map((doc) => (
                          <option key={doc.id} value={doc.id}>
                            د. {doc.full_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Medication Items */}
                  <div className="space-y-3">
                    {rxItems.map((item, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
                      >
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-700">
                            الدواء #{idx + 1}
                          </span>
                          {rxItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setRxItems((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              className="text-xs text-rose-600 hover:underline"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <input
                            type="text"
                            dir="ltr"
                            required
                            value={item.drugName}
                            onChange={(e) =>
                              setRxItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, drugName: e.target.value }
                                    : row
                                )
                              )
                            }
                            placeholder="Drug Name (e.g. Augmentin 1g)"
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-left text-xs"
                          />
                          <input
                            type="text"
                            dir="ltr"
                            required
                            value={item.dosage}
                            onChange={(e) =>
                              setRxItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, dosage: e.target.value }
                                    : row
                                )
                              )
                            }
                            placeholder="Dosage (e.g. 1 Tablet)"
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-left text-xs"
                          />
                          <input
                            type="text"
                            required
                            value={item.frequency}
                            onChange={(e) =>
                              setRxItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, frequency: e.target.value }
                                    : row
                                )
                              )
                            }
                            placeholder="التكرار (مثال: كل 12 ساعة)"
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            required
                            value={item.duration}
                            onChange={(e) =>
                              setRxItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, duration: e.target.value }
                                    : row
                                )
                              )
                            }
                            placeholder="المدة (مثال: 7 أيام)"
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            value={item.instructions}
                            onChange={(e) =>
                              setRxItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? { ...row, instructions: e.target.value }
                                    : row
                                )
                              )
                            }
                            placeholder="تعليمات الاستخدام (مثال: بعد الأكل)"
                            className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={() =>
                        setRxItems((prev) => [
                          ...prev,
                          {
                            drugName: "",
                            dosage: "",
                            frequency: "كل 12 ساعة",
                            duration: "5 أيام",
                            instructions: "",
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:underline"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      إضافة دواء آخر
                    </button>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      ملاحظات الوصفة (مشفّرة)
                    </label>
                    <textarea
                      rows={2}
                      value={rxNotes}
                      onChange={(e) => setRxNotes(e.target.value)}
                      placeholder="تعليمات إضافية للمريض أو الصيدلي..."
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={
                      isPending ||
                      !encryptionReady ||
                      encounters.length === 0 ||
                      busyKey === "create-rx"
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {isPending && busyKey === "create-rx" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Pill className="h-4 w-4" />
                    )}
                    اعتماد وإصدار الوصفة الطبية
                  </button>
                </form>
              </section>

              {/* Issued Prescriptions List */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5">
                <h3 className="mb-3 text-sm font-bold text-slate-900">
                  الوصفات الصادرة ({prescriptions.length})
                </h3>
                {prescriptions.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                    لا توجد وصفات طبية صادرة لهذا المريض بعد.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {prescriptions.map((rx) => (
                      <div
                        key={rx.id}
                        className="rounded-xl border border-slate-200 p-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="ltr-field font-mono text-xs font-black text-teal-800">
                            {rx.prescription_number}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {new Date(rx.created_at).toLocaleDateString(
                              "en-GB"
                            )}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          د. {rx.doctor_name} • {rx.items.length} صنف دوائي
                        </p>
                        <ul className="mt-2 space-y-1 text-[11px] text-slate-700">
                          {rx.items.map((it, i) => (
                            <li key={i} className="ltr-field text-left font-mono">
                              • {it.drugName} ({it.dosage})
                            </li>
                          ))}
                        </ul>

                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                          <Link
                            href={buildPrintHref(rx.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            طباعة / PDF
                          </Link>

                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleSendRxWhatsapp(rx.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            {isPending && busyKey === `rx-wa:${rx.id}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <MessageSquareText className="h-3.5 w-3.5" />
                            )}
                            {rx.sent_via_whatsapp_at
                              ? "إعادة إرسال واتساب"
                              : "إرسال عبر واتساب"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 3: PRIVATE BEFORE/AFTER & X-RAY MEDIA VAULT */}
          {activeTab === "media" && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <EmrMediaVault
                clinicSlug={clinicSlug}
                patientId={selectedPatient.id}
                activeEncounterId={editingEncounterId}
                attachments={attachments}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}
