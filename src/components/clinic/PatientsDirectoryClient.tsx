"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarPlus,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { upsertPatientAction } from "@/app/clinic/[slug]/actions";
import { upsertPatientSchema } from "@/lib/validation/schemas";
import type { PatientGender, PatientRow } from "@/types/database";

interface PatientsDirectoryClientProps {
  clinicId: string;
  clinicSlug: string;
  querySuffix: string;
  canQuickBook: boolean;
  patients: PatientRow[];
  highlightedPatientId?: string;
}

export function PatientsDirectoryClient({
  clinicId,
  clinicSlug,
  querySuffix,
  canQuickBook,
  patients,
  highlightedPatientId,
}: PatientsDirectoryClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [filterText, setFilterText] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPatient, setEditingPatient] = useState<PatientRow | null>(null);

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [gender, setGender] = useState<PatientGender>("male");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [notes, setNotes] = useState("");
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, string[] | undefined>
  >({});
  const [toast, setToast] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  function openCreateModal() {
    setEditingPatient(null);
    setFullName("");
    setPhone("");
    setNationalId("");
    setGender("male");
    setDateOfBirth("");
    setNotes("");
    setFieldErrors({});
    setModalOpen(true);
  }

  function openEditModal(patient: PatientRow) {
    setEditingPatient(patient);
    setFullName(patient.full_name);
    setPhone(patient.phone);
    setNationalId(patient.national_id ?? "");
    setGender(patient.gender);
    setDateOfBirth(patient.date_of_birth ?? "");
    setNotes(patient.notes ?? "");
    setFieldErrors({});
    setModalOpen(true);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setToast(null);

    const parsed = upsertPatientSchema.safeParse({
      clinicId,
      patientId: editingPatient?.id,
      fullName,
      phone,
      nationalId,
      gender,
      dateOfBirth,
      notes,
    });

    if (!parsed.success) {
      setFieldErrors(parsed.error.flatten().fieldErrors);
      return;
    }

    startTransition(async () => {
      const res = await upsertPatientAction(parsed.data);
      if (!res.ok) {
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        setToast({ type: "error", text: res.messageAr });
        return;
      }
      setModalOpen(false);
      setToast({ type: "success", text: res.messageAr });
      router.refresh();
    });
  }

  const normalizedFilter = filterText.trim().toLowerCase();
  const visiblePatients = normalizedFilter
    ? patients.filter(
        (p) =>
          p.full_name.toLowerCase().includes(normalizedFilter) ||
          p.phone.includes(normalizedFilter) ||
          p.phone_last4.includes(normalizedFilter) ||
          (p.national_id ?? "").includes(normalizedFilter)
      )
    : patients;

  function buildBookHref(patientId: string): string {
    const base = `/clinic/${clinicSlug}/modules/appointments_whatsapp`;
    return querySuffix
      ? `${base}${querySuffix}&bookPatientId=${patientId}`
      : `${base}?bookPatientId=${patientId}`;
  }

  return (
    <div className="space-y-5">
      {toast && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
            toast.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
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
            className="text-xs font-semibold opacity-70 hover:opacity-100"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Header */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              سجل مرضى العيادة ({patients.length})
            </h2>
            <p className="text-xs text-slate-500">
              سجل معزول للعيادة فقط مع توحيد تلقائي لأرقام الجوال السعودية
              وفهرسة آخر 4 أرقام للبحث الفوري.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="تصفية سريعة في القائمة..."
            className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
          />
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            تسجيل مريض جديد
          </button>
        </div>
      </section>

      {/* Patients Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        {visiblePatients.length === 0 ? (
          <div className="p-10 text-center">
            <UserPlus className="mx-auto h-9 w-9 text-slate-300" />
            <p className="mt-2 text-sm font-semibold text-slate-700">
              لا توجد سجلات مرضى مطابقة حالياً
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-800"
            >
              <Plus className="h-4 w-4" />
              إضافة أول مريض
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">الاسم الكامل</th>
                  <th className="px-4 py-3 text-start">رقم الجوال</th>
                  <th className="px-4 py-3 text-start">الهوية / الإقامة</th>
                  <th className="px-4 py-3 text-start">الجنس</th>
                  <th className="px-4 py-3 text-start">ملاحظات إدارية</th>
                  <th className="px-4 py-3 text-end">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {visiblePatients.map((patient) => {
                  const isHighlighted = highlightedPatientId === patient.id;
                  return (
                    <tr
                      key={patient.id}
                      className={
                        isHighlighted
                          ? "bg-teal-50/80 ring-1 ring-inset ring-teal-300"
                          : "hover:bg-slate-50/80"
                      }
                    >
                      <td className="px-4 py-3 font-bold text-slate-900">
                        {patient.full_name}
                      </td>
                      <td className="ltr-field whitespace-nowrap px-4 py-3 font-mono text-slate-700">
                        {patient.phone}
                      </td>
                      <td className="ltr-field whitespace-nowrap px-4 py-3 font-mono text-slate-600">
                        {patient.national_id ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {patient.gender === "male" ? "ذكر" : "أنثى"}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-slate-600">
                        {patient.notes || "—"}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(patient)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-700 transition hover:bg-slate-100"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            تعديل
                          </button>
                          {canQuickBook && (
                            <Link
                              href={buildBookHref(patient.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1.5 font-semibold text-white transition hover:bg-teal-800"
                            >
                              <CalendarPlus className="h-3.5 w-3.5" />
                              حجز سريع
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between border-b border-slate-100 pb-3.5">
              <h3 className="text-base font-bold text-slate-900">
                {editingPatient ? "تعديل ملف المريض" : "تسجيل مريض جديد"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الاسم الكامل *
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="مثال: عبدالله محمد القحطاني"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
                {fieldErrors.fullName?.[0] && (
                  <p className="mt-1 text-xs text-rose-600">
                    {fieldErrors.fullName[0]}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    رقم الجوال *
                  </label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="05XXXXXXXX"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-left text-sm focus:border-teal-600 focus:outline-none"
                  />
                  {fieldErrors.phone?.[0] && (
                    <p className="mt-1 text-xs text-rose-600">
                      {fieldErrors.phone[0]}
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    رقم الهوية / الإقامة (اختياري)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={nationalId}
                    onChange={(e) => setNationalId(e.target.value)}
                    placeholder="10XXXXXXXX"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-left text-sm focus:border-teal-600 focus:outline-none"
                  />
                  {fieldErrors.nationalId?.[0] && (
                    <p className="mt-1 text-xs text-rose-600">
                      {fieldErrors.nationalId[0]}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    الجنس *
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as PatientGender)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none"
                  >
                    <option value="male">ذكر</option>
                    <option value="female">أنثى</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    تاريخ الميلاد (اختياري)
                  </label>
                  <input
                    type="date"
                    dir="ltr"
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-left text-sm focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  ملاحظات إدارية (غير طبية)
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="ملاحظات تواصل أو مواعيد مفضلة (لا تكتب تشخيصاً طبياً هنا)"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60"
                >
                  {isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {editingPatient ? "حفظ التعديلات" : "اعتماد التسجيل"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
