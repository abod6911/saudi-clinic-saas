"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import {
  DERMATOLOGY_TREATMENT_PRESETS,
  DERMATOLOGY_ZONE_META,
  DERMATOLOGY_ZONES,
  type DermatologyChartState,
  type DermatologyTreatmentPreset,
  type DermatologyZoneEntry,
  type DermatologyZoneKey,
} from "@/lib/emr/charts";

interface DermatologyZoneMapProps {
  value: DermatologyChartState;
  onChange: (next: DermatologyChartState) => void;
  readOnly?: boolean;
}

export function DermatologyZoneMap({
  value,
  onChange,
  readOnly = false,
}: DermatologyZoneMapProps) {
  const [selectedZone, setSelectedZone] = useState<DermatologyZoneKey | null>(
    null
  );

  function updateZone(
    zone: DermatologyZoneKey,
    patch: Partial<DermatologyZoneEntry>
  ) {
    if (readOnly) return;
    const current = value[zone] ?? {
      treatment: "Laser Hair Removal" as DermatologyTreatmentPreset,
    };
    onChange({
      ...value,
      [zone]: {
        ...current,
        ...patch,
      },
    });
  }

  function clearZone(zone: DermatologyZoneKey) {
    if (readOnly) return;
    const next: DermatologyChartState = { ...value };
    delete next[zone];
    onChange(next);
    setSelectedZone(null);
  }

  const faceZones = DERMATOLOGY_ZONES.filter(
    (z) => DERMATOLOGY_ZONE_META[z].group === "face"
  );
  const bodyZones = DERMATOLOGY_ZONES.filter(
    (z) => DERMATOLOGY_ZONE_META[z].group === "body"
  );

  function renderZoneCard(zone: DermatologyZoneKey) {
    const meta = DERMATOLOGY_ZONE_META[zone];
    const entry = value[zone];
    const isSelected = selectedZone === zone;

    return (
      <button
        key={zone}
        type="button"
        onClick={() => setSelectedZone(isSelected ? null : zone)}
        className={`flex flex-col items-start rounded-xl border p-3 text-start transition ${
          entry
            ? "border-teal-600 bg-teal-50/80 text-teal-950"
            : "border-slate-200 bg-white text-slate-700 hover:border-teal-400"
        } ${isSelected ? "ring-2 ring-teal-600 ring-offset-1" : ""}`}
      >
        <span className="text-xs font-bold">{meta.labelAr}</span>
        <span className="ltr-field text-[10px] text-slate-500">
          {meta.labelEn}
        </span>
        {entry && (
          <span className="ltr-field mt-1.5 rounded bg-teal-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">
            {entry.treatment}
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
      <div>
        <h4 className="text-sm font-bold text-slate-900">
          خريطة مناطق الجلدية والليزر والتجميل (12 Anatomical Zones)
        </h4>
        <p className="text-[11px] text-slate-500">
          {readOnly
            ? "وضع القراءة فقط (كشف معتمد ومقفول)"
            : "اختر المنطقة التشريحية لتسجيل الإجراء ومعاملات الطاقة (Fluence) أو الوحدات (Units)"}
        </p>
      </div>

      <div className="space-y-3">
        <div>
          <p className="mb-1.5 text-[11px] font-bold text-slate-500">
            مناطق الوجه
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {faceZones.map(renderZoneCard)}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[11px] font-bold text-slate-500">
            مناطق الجسم
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {bodyZones.map(renderZoneCard)}
          </div>
        </div>
      </div>

      {/* Zone Detail Editor */}
      {selectedZone && (
        <div className="rounded-xl border border-teal-200 bg-white p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-900">
              المنطقة: {DERMATOLOGY_ZONE_META[selectedZone].labelAr} (
              <span className="ltr-field">
                {DERMATOLOGY_ZONE_META[selectedZone].labelEn}
              </span>
              )
            </span>
            <div className="flex items-center gap-2">
              {!readOnly && value[selectedZone] && (
                <button
                  type="button"
                  onClick={() => clearZone(selectedZone)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  إزالة المنطقة
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedZone(null)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                إغلاق
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                نوع الإجراء / الجلسة
              </label>
              <select
                disabled={readOnly}
                dir="ltr"
                value={value[selectedZone]?.treatment ?? "Laser Hair Removal"}
                onChange={(e) =>
                  updateZone(selectedZone, {
                    treatment: e.target.value as DermatologyTreatmentPreset,
                  })
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-left text-xs font-semibold focus:border-teal-600 focus:outline-none disabled:bg-slate-50"
              >
                {DERMATOLOGY_TREATMENT_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                الطاقة / الجرعة (Fluence)
              </label>
              <input
                type="text"
                dir="ltr"
                readOnly={readOnly}
                value={value[selectedZone]?.energyFluence ?? ""}
                onChange={(e) =>
                  updateZone(selectedZone, { energyFluence: e.target.value })
                }
                placeholder="e.g. 14 J/cm²"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left text-xs focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                الوحدات / رقم الجلسة
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  dir="ltr"
                  readOnly={readOnly}
                  value={value[selectedZone]?.units ?? ""}
                  onChange={(e) =>
                    updateZone(selectedZone, { units: e.target.value })
                  }
                  placeholder="20 U"
                  className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-left text-xs focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
                />
                <input
                  type="number"
                  dir="ltr"
                  min={1}
                  max={100}
                  readOnly={readOnly}
                  value={value[selectedZone]?.sessionNumber ?? ""}
                  onChange={(e) =>
                    updateZone(selectedZone, {
                      sessionNumber: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    })
                  }
                  placeholder="#1"
                  className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-left text-xs focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
                />
              </div>
            </div>
          </div>

          <div className="mt-3">
            <input
              type="text"
              readOnly={readOnly}
              value={value[selectedZone]?.notes ?? ""}
              onChange={(e) =>
                updateZone(selectedZone, { notes: e.target.value })
              }
              placeholder="ملاحظات سريرية للمنطقة (Spot size, cooling, post-care)..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none read-only:bg-slate-50"
            />
          </div>
        </div>
      )}
    </div>
  );
}
