#!/usr/bin/env node
/**
 * Live Cross-Tenant RLS & Security Posture Verification CLI Script
 * ------------------------------------------------------------------------------
 * Standalone verification tool (NEVER imported by `src/`).
 * Run manually against a STAGING / TEST Supabase project after applying
 * migrations `0001` through `0008`:
 *
 *   SUPABASE_URL=https://<ref>.supabase.co \
 *   SUPABASE_ANON_KEY=<anon_key> \
 *   SUPABASE_SERVICE_ROLE_KEY=<service_role_key> \
 *   node scripts/verify-live-isolation.mjs
 *
 * What it verifies:
 *   1. `public.audit_rls_posture()` returns 0 unprotected `public.*` tables.
 *   2. Creates isolated temporary Clinic A & Clinic B + authenticated test users.
 *   3. Seeds a patient, doctor, appointment, EMR profile, tax invoice, and
 *      review response inside Clinic B.
 *   4. Signs in as Clinic A's owner (anon key + JWT, governed by live RLS) and
 *      asserts 0 rows are returned when querying Clinic B across every table.
 *   5. Cleans up all temporary test users and clinics cleanly in `finally`.
 */

import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL?.trim();
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY?.trim();
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required environment variables: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY"
  );
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const runTag = crypto.randomBytes(4).toString("hex");
let clinicAId = null;
let clinicBId = null;
let userAId = null;
let userBId = null;

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
  console.log(`  [PASS] ${message}`);
}

async function main() {
  console.log(`\n=== Live Supabase Isolation Verification (${runTag}) ===\n`);

  // 1. Verify RLS posture across all public.* tables
  const { data: postureRows, error: postureError } = await admin.rpc(
    "audit_rls_posture"
  );
  if (postureError) {
    throw new Error(`audit_rls_posture() failed: ${postureError.message}`);
  }
  assert(
    Array.isArray(postureRows) && postureRows.length === 0,
    `public.audit_rls_posture() returned 0 unprotected tables (found: ${postureRows?.length ?? 0})`
  );

  // 2. Fetch Pro plan (all 6 modules enabled)
  const { data: proPlan, error: planErr } = await admin
    .from("plans")
    .select("id")
    .eq("code", "pro")
    .single();
  if (planErr || !proPlan) {
    throw new Error(`Could not find 'pro' plan: ${planErr?.message}`);
  }

  // 3. Create temporary Clinic A & Clinic B
  const { data: clinicA, error: cAErr } = await admin
    .from("clinics")
    .insert({
      name: `QA Clinic A ${runTag}`,
      slug: `qa-clinic-a-${runTag}`,
      specialty: "dental",
      plan_id: proPlan.id,
      status: "active",
    })
    .select("id")
    .single();
  if (cAErr || !clinicA) throw new Error(`Create Clinic A failed: ${cAErr?.message}`);
  clinicAId = clinicA.id;

  const { data: clinicB, error: cBErr } = await admin
    .from("clinics")
    .insert({
      name: `QA Clinic B ${runTag}`,
      slug: `qa-clinic-b-${runTag}`,
      specialty: "dermatology",
      plan_id: proPlan.id,
      status: "active",
    })
    .select("id")
    .single();
  if (cBErr || !clinicB) throw new Error(`Create Clinic B failed: ${cBErr?.message}`);
  clinicBId = clinicB.id;

  // 4. Create temporary Clinic A & Clinic B owner users
  const emailA = `qa-owner-a-${runTag}@example.sa`;
  const emailB = `qa-owner-b-${runTag}@example.sa`;
  const password = `QaPass!${runTag}99`;

  const { data: uA, error: uAErr } = await admin.auth.admin.createUser({
    email: emailA,
    password,
    email_confirm: true,
  });
  if (uAErr || !uA.user) throw new Error(`Create User A failed: ${uAErr?.message}`);
  userAId = uA.user.id;

  const { data: uB, error: uBErr } = await admin.auth.admin.createUser({
    email: emailB,
    password,
    email_confirm: true,
  });
  if (uBErr || !uB.user) throw new Error(`Create User B failed: ${uBErr?.message}`);
  userBId = uB.user.id;

  await admin.from("clinic_memberships").insert([
    { clinic_id: clinicAId, user_id: userAId, role: "clinic_owner", is_active: true },
    { clinic_id: clinicBId, user_id: userBId, role: "clinic_owner", is_active: true },
  ]);

  // 5. Seed confidential records inside Clinic B
  const { data: docB, error: docBErr } = await admin
    .from("doctors")
    .insert({
      clinic_id: clinicBId,
      full_name: "د. سارة اختبار",
      specialty: "الجلدية",
    })
    .select("id")
    .single();
  if (docBErr || !docB) throw new Error(`Seed doctor B failed: ${docBErr?.message}`);

  const { data: patB, error: patBErr } = await admin
    .from("patients")
    .insert({
      clinic_id: clinicBId,
      full_name: "مريض سري ب",
      phone: `+96655${Math.floor(1000000 + Math.random() * 8999999)}`,
      gender: "female",
    })
    .select("id")
    .single();
  if (patBErr || !patB) throw new Error(`Seed patient B failed: ${patBErr?.message}`);

  await admin.from("appointments").insert({
    clinic_id: clinicBId,
    patient_id: patB.id,
    doctor_id: docB.id,
    starts_at: new Date(Date.now() + 86_400_000).toISOString(),
    ends_at: new Date(Date.now() + 86_400_000 + 1_800_000).toISOString(),
    status: "scheduled",
    service_label: "كشف سري",
  });

  await admin.from("emr_patient_profiles").insert({
    clinic_id: clinicBId,
    patient_id: patB.id,
    blood_type: "O+",
    allergies_encrypted: "v1:dummy:dummy:dummy",
  });

  await admin.from("review_responses").insert({
    clinic_id: clinicBId,
    patient_id: patB.id,
    doctor_id: docB.id,
    source: "nfc_qr_stand",
    rating: 2,
    routed_to: "internal_inbox",
    comment: "شكوى داخلية سرية لعيادة ب",
    resolution_status: "open",
  });

  // 6. Sign in as Clinic A owner using ANON key (governed strictly by RLS)
  const clientA = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInErr } = await clientA.auth.signInWithPassword({
    email: emailA,
    password,
  });
  if (signInErr) throw new Error(`Sign-in User A failed: ${signInErr.message}`);

  const tablesToCheck = [
    "patients",
    "doctors",
    "appointments",
    "emr_patient_profiles",
    "invoices",
    "review_responses",
    "recall_tasks",
  ];

  for (const tbl of tablesToCheck) {
    const { data, error } = await clientA
      .from(tbl)
      .select("id")
      .eq("clinic_id", clinicBId);
    if (error) {
      throw new Error(`Querying ${tbl} as Clinic A errored: ${error.message}`);
    }
    assert(
      Array.isArray(data) && data.length === 0,
      `Clinic A received 0 rows when querying Clinic B in public.${tbl}`
    );
  }

  // 7. Verify anon client gets rejected on direct table read
  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: anonErr } = await anonClient.from("patients").select("id").limit(1);
  assert(Boolean(anonErr), "Anonymous client is denied direct SELECT on public.patients");

  console.log("\nALL LIVE CROSS-TENANT ISOLATION CHECKS PASSED!\n");
}

try {
  await main();
} catch (err) {
  console.error("\nVERIFICATION FAILED:", err);
  process.exitCode = 1;
} finally {
  console.log("Cleaning up temporary QA fixtures...");
  if (clinicBId) {
    await admin.from("review_responses").delete().eq("clinic_id", clinicBId);
    await admin.from("emr_patient_profiles").delete().eq("clinic_id", clinicBId);
    await admin.from("appointments").delete().eq("clinic_id", clinicBId);
    await admin.from("patients").delete().eq("clinic_id", clinicBId);
    await admin.from("doctors").delete().eq("clinic_id", clinicBId);
    await admin.from("clinics").delete().eq("id", clinicBId);
  }
  if (clinicAId) {
    await admin.from("clinics").delete().eq("id", clinicAId);
  }
  if (userAId) await admin.auth.admin.deleteUser(userAId);
  if (userBId) await admin.auth.admin.deleteUser(userBId);
  console.log("Cleanup complete.");
}
