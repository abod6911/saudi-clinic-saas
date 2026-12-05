"use client";

import { useState } from "react";
import {
  DENTAL_CONDITION_META,
  DENTAL_CONDITIONS,
  FDI_LOWER_LEFT,
  FDI_LOWER_RIGHT,
  FDI_UPPER_LEFT,
  FDI_UPPER_RIGHT,
  type DentalChartState,
  type DentalCondition,
  type FdiToothNumber,
} from "@/lib/emr/charts";

interface DentalChartInteractiveProps {
  value: DentalChartState;
  onChange: (next: DentalChartState) => void;
  readOnly?: boolean;
}

export function DentalChartInteractive({
  value,
  onChange,
  readOnly = false,
}: DentalChartInteractiveProps) {
  const [selectedTooth, setSelectedTooth] = useState<FdiToothNumber | null>(
    null
  );

  function setToothCondition(tooth: FdiToothNumber, condition: DentalCondition) {
    if (readOnly) return;
    const next: DentalChartState = { ...value };
    const existingNote = next[tooth]?.note ?? "";
    if (condition === "healthy" && !existingNote) {
      delete next[tooth];
    } else {
      next[tooth] = existingNote ? { condition, note: existingNote } : { condition };
    }
    onChange(next);
  }

  function setToothNote(tooth: FdiToothNumber, note: string) {
    if (readOnly) return;
    const next: DentalChartState = { ...value };
    const condition = next[tooth]?.condition ?? "healthy";
    if (condition === "healthy" && !note.trim()) {
      delete next[tooth];
    } else {
      next[tooth] = { condition, note };
    }
    onChange(next);
  }

  function renderToothButton(tooth: FdiToothNumber) {
    const entry = value[tooth];
    const condition: DentalCondition = entry?.condition ?? "healthy";
    const meta = DENTAL_CONDITION_META[condition];
    const isSelected = selectedTooth === tooth;

    return (
      <button
        key={tooth}
        type="button"
        onClick={() => setSelectedTooth(isSelected ? null : tooth)}
        title={`Tooth ${tooth} — ${meta.labelAr} (${meta.labelEn})`}
        className={`relative flex h-12 flex-col items-center justify-center rounded-xl border-2 font-mono text-xs font-bold transition ${meta.fillClass} ${
          isSelected ? "ring-2 ring-teal-600 ring-offset-1" : ""
        }`}
      >
        <span>{tooth}</span>
        {entry?.note && (
          <span className="mt-0.5 h-1.5 w-1.5 rounded-full bg-teal-700" />
        )}
      </button>
    );
  }

  const activeEntries = Object.entries(value) as Array<
    [FdiToothNumber, { condition: DentalCondition; note?: string }]
  >;

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-slate-900">
            مخطط الأسنان الرقمي (FDI 32-Tooth Chart)
          </h4>
          <p className="text-[11px] text-slate-500">
            {readOnly
              ? "وضع القراءة فقط (كشف معتمد ومقفول)"
              : "انقر على أي سن لتحديد حالته السريرية وإضافة ملاحظة"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {DENTAL_CONDITIONS.filter((c) => c !== "healthy").map((cond) => (
            <span
              key={cond}
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${DENTAL_CONDITION_META[cond].badgeClass}`}
            >
              {DENTAL_CONDITION_META[cond].labelAr}
            </span>
          ))}
        </div>
      </div>

      {/* Anatomical FDI Grid (Always LTR left-to-right arch perspective) */}
      <div dir="ltr" className="space-y-3 overflow-x-auto pb-1">
        <div>
          <div className="mb-1 flex justify-between px-1 text-[10px] font-bold text-slate-400 uppercase">
            <span>Upper Right (18–11)</span>
            <span>Upper Left (21–28)</span>
          </div>
          <div className="grid min-w-[640px] grid-cols-16 gap-1.5">
            {FDI_UPPER_RIGHT.map(renderToothButton)}
            {FDI_UPPER_LEFT.map(renderToothButton)}
          </div>
        </div>

        <div className="border-t border-dashed border-slate-300" />

        <div>
          <div className="grid min-w-[640px] grid-cols-16 gap-1.5">
            {FDI_LOWER_RIGHT.map(renderToothButton)}
            {FDI_LOWER_LEFT.map(renderToothButton)}
          </div>
          <div className="mt-1 flex justify-between px-1 text-[10px] font-bold text-slate-400 uppercase">
            <span>Lower Right (48–41)</span>
            <span>Lower Left (31–38)</span>
          </div>
        </div>
      </div>

      {/* Tooth Inspector */}
      {selectedTooth && (
        <div className="rounded-xl border border-teal-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-900">
              السن رقم{" "}
              <span className="ltr-field rounded bg-teal-50 px-2 py-0.5 font-mono text-teal-800">
                #{selectedTooth}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSelectedTooth(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              إغلاق
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {DENTAL_CONDITIONS.map((cond) => {
              const meta = DENTAL_CONDITION_META[cond];
              const isCurrent =
                (value[selectedTooth]?.condition ?? "healthy") === cond;
              return (
                <button
                  key={cond}
                  type="button"
                  disabled={readOnly}
                  onClick={() => setToothCondition(selectedTooth, cond)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition disabled:cursor-default ${
                    isCurrent
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {meta.labelAr}
                </button>
              );
            })}
          </div>

          <div className="mt-3">
            <input
              type="text"
              readOnly={readOnly}
              value={value[selectedTooth]?.note ?? ""}
              onChange={(e) => setToothNote(selectedTooth, e.target.value)}
              placeholder="ملاحظة سريرية خاصة بهذا السن (مثال: MOD composite / حساس للبارد)..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
            />
          </div>
        </div>
      )}

      {/* Marked Teeth Summary */}
      {activeEntries.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
          {activeEntries.map(([tooth, entry]) => (
            <button
              key={tooth}
              type="button"
              onClick={() => setSelectedTooth(tooth)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold ${DENTAL_CONDITION_META[entry.condition].badgeClass}`}
            >
              <span className="ltr-field font-mono">#{tooth}</span>
              <span>{DENTAL_CONDITION_META[entry.condition].labelAr}</span>
              {entry.note && <span className="opacity-75">({entry.note})</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
