import { writeAuditLog } from "@/lib/security/audit";
import {
  decryptClinicalText,
  decryptNullableClinicalText,
  isEmrEncryptionConfigured,
} from "@/lib/security/crypto";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  AppRole,
  DecryptedEmrEncounter,
  DecryptedEmrPatientProfile,
  DecryptedEmrPrescription,
  EmrAttachmentRow,
  EmrEncounterRow,
  EmrPatientProfileRow,
  EmrPrescriptionItem,
  EmrPrescriptionRow,
} from "@/types/database";

export interface LoadedPatientEmrBundle {
  encryptionReady: boolean;
  decryptionError: string | null;
  profile: DecryptedEmrPatientProfile | null;
  encounters: DecryptedEmrEncounter[];
  prescriptions: DecryptedEmrPrescription[];
  attachments: EmrAttachmentRow[];
}

interface RawEncounterJoinRow extends EmrEncounterRow {
  doctor:
    | { full_name: string; specialty: string }
    | Array<{ full_name: string; specialty: string }>
    | null;
}

interface RawPrescriptionJoinRow extends EmrPrescriptionRow {
  doctor: { full_name: string } | Array<{ full_name: string }> | null;
}

export async function loadPatientEmrBundle(params: {
  clinicId: string;
  patientId: string;
  actorUserId: string;
  actorRole: AppRole;
}): Promise<LoadedPatientEmrBundle> {
  const { clinicId, patientId, actorUserId, actorRole } = params;
  const encryptionReady = isEmrEncryptionConfigured();
  const supabase = await createSupabaseServerClient();

  const [profileRes, encountersRes, prescriptionsRes, attachmentsRes] =
    await Promise.all([
      supabase
        .from("emr_patient_profiles")
        .select("*")
        .eq("clinic_id", clinicId)
        .eq("patient_id", patientId)
        .maybeSingle(),
      supabase
        .from("emr_encounters")
        .select("*, doctor:doctors(full_name, specialty)")
        .eq("clinic_id", clinicId)
        .eq("patient_id", patientId)
        .order("created_at", { ascending: false })
        .limit(40),
      supabase
        .from("emr_prescriptions")
        .select("*, doctor:doctors(full_name)")
        .eq("clinic_id", clinicId)
        .eq("patient_id", patientId)
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("emr_attachments")
        .select("*")
        .eq("clinic_id", clinicId)
        .eq("patient_id", patientId)
        .order("created_at", { ascending: false })
        .limit(40),
    ]);

  // Log clinical record access for PDPL/healthcare auditability
  try {
    await writeAuditLog({
      clinicId,
      actorUserId,
      actorRole,
      action: "emr.patient_record_viewed",
      entityType: "patient",
      entityId: patientId,
      metadata: {
        encounterCount: encountersRes.data?.length ?? 0,
      },
    });
  } catch {
    // Do not block clinical view if audit insert hits transient failure
  }

  const attachments = (attachmentsRes.data ?? []) as EmrAttachmentRow[];

  if (!encryptionReady) {
    return {
      encryptionReady: false,
      decryptionError:
        "مفتاح تشفير الملفات الطبية (EMR_ENCRYPTION_KEY) غير مضبوط في متغيرات البيئة.",
      profile: null,
      encounters: [],
      prescriptions: [],
      attachments,
    };
  }

  try {
    let profile: DecryptedEmrPatientProfile | null = null;
    if (profileRes.data) {
      const p = profileRes.data as EmrPatientProfileRow;
      profile = {
        id: p.id,
        clinic_id: p.clinic_id,
        patient_id: p.patient_id,
        blood_type: p.blood_type,
        allergies: decryptNullableClinicalText(p.allergies_encrypted),
        chronic_conditions: decryptNullableClinicalText(
          p.chronic_conditions_encrypted
        ),
        medications_history: decryptNullableClinicalText(
          p.medications_history_encrypted
        ),
        updated_at: p.updated_at,
      };
    }

    const rawEncounters = (encountersRes.data ??
      []) as unknown as RawEncounterJoinRow[];
    const encounters: DecryptedEmrEncounter[] = rawEncounters.map((row) => {
      const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
      return {
        id: row.id,
        clinic_id: row.clinic_id,
        patient_id: row.patient_id,
        doctor_id: row.doctor_id,
        doctor_name: doc?.full_name ?? "الطبيب المعالج",
        doctor_specialty: doc?.specialty ?? "",
        appointment_id: row.appointment_id,
        specialty_template: row.specialty_template,
        status: row.status,
        parent_encounter_id: row.parent_encounter_id,
        chief_complaint: decryptClinicalText(row.chief_complaint_encrypted),
        clinical_notes: decryptClinicalText(row.clinical_notes_encrypted),
        diagnosis: decryptClinicalText(row.diagnosis_encrypted),
        treatment_plan: decryptClinicalText(row.treatment_plan_encrypted),
        chart_data: row.chart_data ?? {},
        signed_at: row.signed_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    });

    const rawPrescriptions = (prescriptionsRes.data ??
      []) as unknown as RawPrescriptionJoinRow[];
    const prescriptions: DecryptedEmrPrescription[] = rawPrescriptions.map(
      (row) => {
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        return {
          id: row.id,
          clinic_id: row.clinic_id,
          encounter_id: row.encounter_id,
          patient_id: row.patient_id,
          doctor_id: row.doctor_id,
          doctor_name: doc?.full_name ?? "الطبيب المعالج",
          prescription_number: row.prescription_number,
          items: (row.items ?? []) as EmrPrescriptionItem[],
          notes: decryptNullableClinicalText(row.notes_encrypted),
          sent_via_whatsapp_at: row.sent_via_whatsapp_at,
          created_at: row.created_at,
        };
      }
    );

    return {
      encryptionReady: true,
      decryptionError: null,
      profile,
      encounters,
      prescriptions,
      attachments,
    };
  } catch {
    return {
      encryptionReady: true,
      decryptionError:
        "تعذّر فك تشفير أحد السجلات الطبية. تحقق من تطابق مفتاح EMR_ENCRYPTION_KEY.",
      profile: null,
      encounters: [],
      prescriptions: [],
      attachments,
    };
  }
}
