"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  Stethoscope,
  XCircle,
} from "lucide-react";
import {
  createDoctorAction,
  toggleDoctorActiveAction,
} from "@/app/clinic/[slug]/actions";
import { createDoctorSchema } from "@/lib/validation/schemas";
import type { DoctorRow } from "@/types/database";

interface DoctorsDirectoryClientProps {
  clinicId: string;
  doctors: DoctorRow[];
}

export function DoctorsDirectoryClient({
  clinicId,
  doctors,
}: DoctorsDirectoryClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [fullName, setFullName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [slotDurationMinutes, setSlotDurationMinutes] = useState(30);
  const [commissionRate, setCommissionRate] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, string[] | undefined>
  >({});
  const [toast, setToast] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    setToast(null);

    const parsed = createDoctorSchema.safeParse({
      clinicId,
      fullName,
      specialty,
      slotDurationMinutes,
      commissionRate,
    });

    if (!parsed.success) {
      setFieldErrors(parsed.error.flatten().fieldErrors);
      return;
    }

    setBusyId("create");
    startTransition(async () => {
      const res = await createDoctorAction(parsed.data);
      setBusyId(null);
      if (!res.ok) {
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        setToast({ type: "error", text: res.messageAr });
        return;
      }
      setFullName("");
      setSpecialty("");
      setSlotDurationMinutes(30);
      setCommissionRate(0);
      setToast({ type: "success", text: res.messageAr });
      router.refresh();
    });
  }

  function handleToggle(doctorId: string, nextActive: boolean) {
    setToast(null);
    setBusyId(doctorId);
    startTransition(async () => {
      const res = await toggleDoctorActiveAction({
        clinicId,
        doctorId,
        isActive: nextActive,
      });
      setBusyId(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-6">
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

      {/* Create Doctor Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
            <Stethoscope className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              إدارة أطباء العيادة ({doctors.length})
            </h2>
            <p className="text-xs text-slate-500">
              أضف الأطباء واضبط مدة الجلسة الافتراضية لتوليد الأوقات المتاحة
              تلقائياً في محرك المواعيد.
            </p>
          </div>
        </div>

        <form
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5"
          noValidate
        >
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              اسم الطبيب الكامل *
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="مثال: سارة العتيبي"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
            {fieldErrors.fullName?.[0] && (
              <p className="mt-1 text-xs text-rose-600">
                {fieldErrors.fullName[0]}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              التخصص *
            </label>
            <input
              type="text"
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
              placeholder="مثال: تقويم أسنان"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
            {fieldErrors.specialty?.[0] && (
              <p className="mt-1 text-xs text-rose-600">
                {fieldErrors.specialty[0]}
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              مدة الموعد (دقيقة)
            </label>
            <select
              value={slotDurationMinutes}
              onChange={(e) => setSlotDurationMinutes(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none"
            >
              <option value={15}>15 دقيقة</option>
              <option value={20}>20 دقيقة</option>
              <option value={30}>30 دقيقة</option>
              <option value={45}>45 دقيقة</option>
              <option value={60}>60 دقيقة</option>
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={isPending && busyId === "create"}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60"
            >
              {isPending && busyId === "create" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              إضافة الطبيب
            </button>
          </div>
        </form>
      </section>

      {/* Doctors List */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {doctors.length === 0 ? (
          <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            لم تتم إضافة أطباء بعد. أضف أول طبيب أعلاه لبدء حجز المواعيد.
          </div>
        ) : (
          doctors.map((doctor) => {
            const isUpdating = isPending && busyId === doctor.id;
            return (
              <div
                key={doctor.id}
                className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-base font-bold text-slate-900">
                      د. {doctor.full_name}
                    </h3>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        doctor.is_active
                          ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                          : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                      }`}
                    >
                      {doctor.is_active ? "نشط" : "موقوف"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {doctor.specialty}
                  </p>
                  <p className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    <Clock className="h-3.5 w-3.5 text-teal-700" />
                    مدة الكشف الافتراضية: {doctor.slot_duration_minutes} دقيقة
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={doctor.is_active}
                  disabled={isPending}
                  onClick={() => handleToggle(doctor.id, !doctor.is_active)}
                  className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-60 ${
                    doctor.is_active
                      ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      : "bg-teal-700 text-white hover:bg-teal-800"
                  }`}
                >
                  {isUpdating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : doctor.is_active ? (
                    "إيقاف مؤقت"
                  ) : (
                    "تفعيل الطبيب"
                  )}
                </button>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
