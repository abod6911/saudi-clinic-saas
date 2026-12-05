# Saudi Medical Clinic SaaS Platform — Authoritative Architecture Baseline

> **Status:** Authoritative Baseline (Phase 0 & Phase 1)  
> **Primary Locale:** Arabic (`ar`, `dir="rtl"`) with structured LTR support for medical codes, slugs, phone numbers, and technical fields.  
> **Target Market:** Saudi Arabian private clinics (Dental, Dermatology & Laser, Physiotherapy, General Practice).

---

## 1. Multi-Tenant Isolation Model

The platform operates as a **shared-database, shared-schema, strictly row-isolated multi-tenant SaaS** backed by PostgreSQL + Supabase Auth.

### Core Isolation Guarantees
1. **Tenant Keying:** Every tenant-owned record carries a non-null `clinic_id` foreign key referencing `public.clinics(id)`. The only intentionally nullable `clinic_id` exists on `public.clinic_memberships` for platform-level `super_admin` operators (enforced via table-level `CHECK` constraint) and `public.audit_logs` for platform-wide administrative events.
2. **Database-Enforced Row Level Security (`FORCE ROW LEVEL SECURITY`):**
   - Every table in `public` has both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
   - Policies explicitly target `TO authenticated` (never deprecated `auth.role()`).
   - No `anon` role access is granted to any tenant table or helper RPC.
   - A member of **Clinic A** can never `SELECT`, `INSERT`, `UPDATE`, or `DELETE` rows belonging to **Clinic B**.
3. **Trusted Identity Source:**
   - Authorization never trusts `user_metadata` (which is user-editable in Supabase Auth).
   - Authorization is resolved exclusively from `auth.uid()` joined against active rows in `public.clinic_memberships`.
4. **Key Separation:**
   - Browser/client code uses ONLY `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
   - `SUPABASE_SERVICE_ROLE_KEY` is restricted exclusively to server-only modules (`import "server-only"`) and is never imported by any Client Component.
5. **Immutable Audit Trail (`public.audit_logs`):**
   - Protected at three independent layers:
     1. PostgreSQL privileges: `UPDATE` and `DELETE` revoked from `anon` and `authenticated`.
     2. RLS: No `UPDATE` or `DELETE` policies exist for non-service roles.
     3. Trigger guard: `BEFORE UPDATE OR DELETE` trigger raises an exception for all non-service roles.

---

## 2. Modular Package & Feature-Flag Architecture (6-Module Registry)

All capabilities are governed by a **Single Source of Truth** in `src/lib/modules/registry.ts` and mirrored in PostgreSQL constraints.

### Canonical 6-Module Registry

| Module Key | Arabic Name | English Name | Route Prefix | Permitted Tenant Roles |
| :--- | :--- | :--- | :--- | :--- |
| `appointments_whatsapp` | المواعيد وتأكيدات واتساب | Appointments & WhatsApp | `/modules/appointments_whatsapp` | `clinic_owner`, `doctor`, `receptionist` |
| `live_queue` | طابور الانتظار الحي | Live Queue & Waiting Room | `/modules/live_queue` | `clinic_owner`, `doctor`, `receptionist` |
| `smart_emr` | الملف الطبي الذكي | Smart Specialty EMR | `/modules/smart_emr` | `clinic_owner`, `doctor` |
| `billing_packages` | الفوترة والباقات | Billing & Treatment Packages | `/modules/billing_packages` | `clinic_owner`, `receptionist` |
| `auto_recall` | الاستدعاء التلقائي والمتابعة | Automated Recall & Follow-up | `/modules/auto_recall` | `clinic_owner`, `receptionist` |
| `smart_reviews` | التقييمات الذكية والسمعة | Smart Reviews & Reputation | `/modules/smart_reviews` | `clinic_owner` |

### Default Commercial Packages (`public.plans`)

| Plan Code | Arabic Name | SAR / Month | Enabled Modules by Default | Default Limits |
| :--- | :--- | ---: | :--- | :--- |
| `starter` | الباقة الأساسية | 499 | `appointments_whatsapp`, `live_queue` | 3 doctors, 5 staff, 500 reminders/mo |
| `growth` | باقة النمو | 999 | `appointments_whatsapp`, `live_queue`, `smart_emr`, `billing_packages` | 8 doctors, 15 staff, 2,000 reminders/mo |
| `pro` | الباقة الاحترافية | 1,699 | All 6 modules enabled | 25 doctors, 50 staff, 10,000 reminders/mo |
| `custom` | باقة مخصصة | 0 | All 6 `false` by default (configured via `clinic_feature_overrides`) | Custom enterprise limits |

### Deterministic Feature Resolution Precedence
Both SQL (`public.is_clinic_module_enabled`) and TypeScript (`resolveEffectiveModules`) implement the identical deterministic formula:

```text
effective(clinic, module_key) =
  COALESCE(
    clinic_feature_overrides.is_enabled,
    (plans.default_modules ->> module_key)::boolean,
    false
  )
```

Unknown or invalid module keys always evaluate to `false` (fail-closed).

### 3-Layer Feature-Gating Enforcement
1. **Layer 1 — UI (`<FeatureGate>` & Dynamic Sidebar):**
   - Renders navigation links and UI blocks only when `isModuleEnabled && isRoleAllowedForModule`.
2. **Layer 2 — Route Guard (`/clinic/[slug]/modules/[moduleKey]`):**
   - Server-side check validates session, clinic membership, role permission, and effective module enablement.
   - Direct URL navigation to a disabled module renders a clean Arabic HTTP `403` screen: *"الموديول غير مفعّل في باقتك الحالية"*.
3. **Layer 3 — Server Actions & API Routes (`requireClinicModule`):**
   - Every module API handler and Server Action invokes `requireClinicModule(clinicId, moduleKey)` before touching data and returns HTTP `403` on denial.

---

## 3. Role-Based Access Control (RBAC) Matrix

| Capability / Resource | `super_admin` | `clinic_owner` | `doctor` | `receptionist` |
| :--- | :---: | :---: | :---: | :---: |
| Platform Control Panel (`/admin`) | Allow | **Deny** | **Deny** | **Deny** |
| Create Clinics / Switch Plans / Toggle Overrides | Allow | **Deny** | **Deny** | **Deny** |
| Preview Any Clinic Workspace (Role Simulator) | Allow | **Deny** | **Deny** | **Deny** |
| Clinic Workspace (`/clinic/[slug]`) | Allow (any) | Allow (own) | Allow (own) | Allow (own) |
| `appointments_whatsapp` (if enabled) | Preview | Allow | Allow | Allow |
| `live_queue` (if enabled) | Preview | Allow | Allow | Allow |
| `smart_emr` (if enabled) | Preview | Allow | Allow | **Deny** |
| `billing_packages` (if enabled) | Preview | Allow | **Deny** | Allow |
| `auto_recall` (if enabled) | Preview | Allow | **Deny** | Allow |
| `smart_reviews` (if enabled) | Preview | Allow | **Deny** | **Deny** |
| View Clinic Audit Logs | All Clinics | Own Clinic | **Deny** | **Deny** |
| View Full Clinic Staff Roster | All Clinics | Own Clinic | **Deny** | **Deny** |

### Explicit Security Invariants
- `receptionist` **CANNOT** access `smart_emr` or view `audit_logs`.
- `doctor` **CANNOT** access `billing_packages` financial controls or query/export full clinic rosters (`clinic_memberships` RLS restricts doctors to their own row).
- `clinic_owner` has full access to enabled modules and audit logs for their own clinic, and **ZERO** access to `/admin`.
- `super_admin` manages platform tenants, packages, feature overrides, and global audit logs via `/admin`.

---

## 4. Security & Data-Protection Architecture

1. **Middleware Boundary (`src/middleware.ts`):**
   - Refreshes Supabase SSR session cookies safely on every request.
   - Enforces authentication for `/admin/*`, `/clinic/*`, and `/api/admin/*` / `/api/clinics/*`.
   - Unauthenticated users are redirected to `/login?next=<path>` (or receive HTTP `401` on API routes).
2. **Server-Side Authorization (`src/lib/security/session.ts` & `src/lib/security/rbac.ts`):**
   - Never relies solely on middleware; every Server Component, Server Action, and API Route independently verifies `supabase.auth.getUser()` and membership role via database queries governed by RLS.
3. **Strict Input Validation (Zod):**
   - Every form submission, Server Action payload, route parameter, and JSON API body is validated through Zod schemas before any database call.
4. **Auditability:**
   - Every clinic creation, package switch, status change, and individual module override writes a structured immutable entry to `public.audit_logs` capturing `actor_user_id`, `actor_role`, `action`, `entity_type`, `entity_id`, `metadata`, and request IP.

---

## 5. 7-Phase Delivery Roadmap

| Phase | Scope | Status |
| :--- | :--- | :--- |
| **Phase 0** | Workspace Audit & Authoritative Baseline (`docs/ARCHITECTURE.md`, strict TS, RTL Tailwind, Supabase SSR setup) | **Completed** |
| **Phase 1** | Multi-Tenant Core, Strict RLS, 6-Module Registry, 3-Layer Feature Gating, Auth & RBAC, Super Admin Control Panel (`/admin`), Tenant Workspace Shell (`/clinic/[slug]`), Unit Tests | **Completed** |
| **Phase 2** | Patient Registry, Doctors Directory, Instant Command Search, and Module 1 (`appointments_whatsapp`: 3-Click Smart Booking, Overlap Protection, Waitlist Auto-Fill, WhatsApp Sandbox/Cloud Reminders, Zero-PII `/confirm/[token]`) | **Completed** |
| **Phase 3** | Module 2 (`live_queue`: Rotatable Zero-PII Waiting Room TV Screen, Patient Mobile QR Live Tracker, Atomic Sequential Ticketing, 1-Click Doctor Call-Next, Local QR Generation, Zero-PII Realtime Broadcast) | **Completed** |
| **Phase 4** | Module 3 (`smart_emr`: AES-256-GCM Encrypted Clinical Records, Interactive Dental FDI & Dermatology/Laser Charts, Private `clinic-emr-media` Storage with 2-Minute Signed URLs, Immutable Signed Encounters + Addendums, A4 Print/PDF Prescriptions, 4-Layer Receptionist Lockout) | **Completed** |
| **Phase 5** | Module 4 (`billing_packages`: Halala-Exact Saudi ZATCA Phase 1 TLV QR Invoicing, Immutable Tax Invoices & Credit-Note Refunds, Multi-Session Packages, Partial Payments, Daily Cash Closeout, Doctor Commission Ledger) | **Completed** |
| **Phase 6** | Modules 5 & 6 (`auto_recall` & `smart_reviews`: Automated Post-Visit/Periodic Recall Engine, Fail-Safe Cross-Module Hooks, Post-Invoice WhatsApp & Reception NFC/QR Smart Google Review Router, Immutable Manager Complaint Inbox, Zero-PII `/review/[token]`) | **Completed** |
| **Phase 7** | Final Security Hardening & Production Readiness (`0008_security_hardening.sql`, 10-Min Reception Idle Auto-Lock, Native TOTP 2FA/AAL2 Enforcement, Strict HTTP Security Headers/CSP, Public & Login Rate Limiting, Automated Penetration Suite, Live Isolation CLI Script, Cloudflare WAF & Saudi PDPL Residency Runbook) | **Completed** |

---

## 6. Phase 2 Architecture Details (Patients, Doctors & `appointments_whatsapp`)

### Database Tables (`0003_patients_doctors_appointments.sql`)
- `public.doctors`: Clinic-scoped practitioner directory with configurable `slot_duration_minutes` (10–180) and `commission_rate` (0–100). Managed strictly by `clinic_owner` and `super_admin`.
- `public.patients`: Clinic-scoped patient registry with E.164 normalized `phone`, generated `phone_last4` column for instant search, optional 10-digit `national_id`, and non-clinical administrative `notes`. Unique `(clinic_id, phone)`. `doctor` and `receptionist` roles have **NO DELETE policy**.
- `public.appointments`: Tenant-scoped booking table with `ends_at > starts_at` check, PostgreSQL GiST exclusion constraint (`appointments_no_doctor_overlap`) blocking overlapping active (`scheduled`, `waiting`, `in_progress`) bookings per doctor, cross-tenant FK integrity trigger, and unguessable `confirmation_token` UUID.
- `public.appointment_waitlist`: Date-indexed waitlist supporting automatic 1-click slot filling immediately after appointment cancellations.
- `public.whatsapp_reminders`: Outbox table scheduling `t_minus_24h`, `t_minus_2h`, and `manual_confirmation` messages with full Meta Cloud API / Sandbox Mode payload auditing.

### Layer-3 Database Module Gate & Zero-PII Confirmation Flow
1. **DB-Level Feature Gate:** RLS policies on `appointments`, `appointment_waitlist`, and `whatsapp_reminders` enforce **both** active clinic membership AND `public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true`.
2. **Anti-Scraping Command Search (`/api/clinics/[slug]/patients/search`):** Rejects empty or `<2`-character queries, strips PostgREST filter operators, and strictly caps responses at `10` rows.
3. **Zero-PII Public Token RPCs (`/confirm/[token]`):** Anonymous callers NEVER have direct table grants on `appointments` or `patients`. Instead, `get_appointment_confirmation_preview(uuid)` returns only clinic name, doctor name, service label, time, and status; `respond_to_appointment_token(uuid, decision)` atomically confirms or cancels a `scheduled` appointment, cancels pending reminders, and writes a `system` entry to `audit_logs`.

---

## 7. Phase 3 Architecture Details (Module 2: `live_queue`)

### Database Tables & Atomic RPCs (`0004_live_queue.sql`)
- `public.clinic_queue_boards`: Stores one rotatable, unguessable `board_token` UUID per clinic for `/queue/tv/[boardToken]` (no clinic slugs or UUIDs exposed publicly). Rotatable exclusively by `clinic_owner` and `super_admin` with automatic audit logging.
- `public.queue_tickets`: Tenant-scoped sequential daily tickets (`UNIQUE (clinic_id, queue_date, ticket_number)`), partial unique index preventing duplicate active tickets for the same `appointment_id`, cross-tenant integrity trigger, and unguessable `public_tracking_token` UUID for `/queue/track/[trackingToken]`.
- **Layer-3 DB Module Gate:** All RLS policies on `clinic_queue_boards` and `queue_tickets` require BOTH active clinic membership AND `public.is_clinic_module_enabled(clinic_id, 'live_queue') = true`. `doctor` and `receptionist` roles have **NO DELETE policy**.
- **Atomic RPCs:**
  - `public.issue_queue_ticket(...)`: Uses `pg_advisory_xact_lock` keyed on `(clinic_id, queue_date)` for race-free sequential numbering (`Q-001`, `Q-002`, ...), optional sync with `appointments` (`scheduled -> waiting`), and audit logging.
  - `public.call_next_queue_ticket(...)`: Atomically completes current `in_room`/`called` ticket, claims next `waiting` ticket ordered by `(priority = 'urgent') DESC, checked_in_at ASC, ticket_number ASC` via `FOR UPDATE SKIP LOCKED`, syncs linked appointments, and writes to `audit_logs`.

### Zero-PII Realtime Broadcast & Local QR Architecture
1. **Locked Tables:** `public.queue_tickets` and `public.clinic_queue_boards` revoke all `anon` privileges and are NEVER exposed via Postgres Changes to public clients.
2. **Zero-PII Broadcast:** Every queue mutation emits a lightweight Supabase Realtime Broadcast ping (`{ type: "queue_updated", ts }`) on `queue_refresh:<board_token>`. Public TV screens (`/queue/tv/[boardToken]`) and patient QR trackers (`/queue/track/[trackingToken]`) re-fetch their respective allowlist-projected Zero-PII RPC endpoints (`/api/public/queue/board/[boardToken]`, `/api/public/queue/track/[trackingToken]`), backed by a resilient 15-second fallback poll.
3. **Local QR Generation:** All patient tracking QR codes are generated locally via the `qrcode` package (canvas/SVG) so unguessable tracking URLs never leak to third-party QR image services.

---

## 8. Phase 4 Architecture Details (Module 3: `smart_emr` & SFDA Boundary)

### Clinical Security & Encryption (`0005_smart_emr.sql` & `src/lib/security/crypto.ts`)
- **Application-Layer AES-256-GCM Encryption:** All free-text clinical fields (`allergies_encrypted`, `chronic_conditions_encrypted`, `medications_history_encrypted`, `chief_complaint_encrypted`, `clinical_notes_encrypted`, `diagnosis_encrypted`, `treatment_plan_encrypted`, `notes_encrypted`) are encrypted server-side using `aes-256-gcm` with a fresh 12-byte random IV per write (`v1:<iv_b64>:<authTag_b64>:<ciphertext_b64>`) governed by server-only `EMR_ENCRYPTION_KEY`. Fail-closed: missing or invalid keys throw immediately and never fall back to plaintext.
- **4-Layer Receptionist Lockout:** `receptionist` is strictly denied `smart_emr` across UI (`<FeatureGate>` & sidebar), Route Guard (`403` on `/modules/smart_emr` and `/prescriptions/[id]/print`), Server Actions & Media APIs (`403`), PostgreSQL RLS (`ARRAY['clinic_owner', 'doctor']` + `is_clinic_module_enabled(clinic_id, 'smart_emr')`), and Supabase Storage RLS (`storage.objects`).
- **Immutable Signed Encounters:** PostgreSQL trigger `trg_emr_encounters_lock_signed` and server-side checks block any `UPDATE` after `status = 'signed'` and forbid `DELETE` for all non-service roles. Clinical amendments must be created as linked addendums (`parent_encounter_id`).
- **Private Media Vault (`clinic-emr-media`) & 2-Minute Signed URLs:** Private bucket (`public = false`, `10 MB` cap, allowlisted MIME types: JPEG/PNG/WEBP/PDF) with path-prefix UUID validation (`try_extract_uuid_segment(name, 1)`). Viewing generates ephemeral `120`-second signed URLs with `Cache-Control: no-store, private` and writes an immutable `emr.media_viewed` audit log entry.
- **SFDA Non-SaMD Practice Management Boundary:** The platform strictly provides structured manual clinical documentation, specialty visual charts (FDI 32-tooth & 12-zone dermatology/laser), and doctor-authored prescriptions. It contains **zero** AI diagnosis, symptom checking, or automated drug/dosage recommendations.

---

## 9. Phase 5 Architecture Details (Module 4: `billing_packages` & ZATCA Phase 1)

### Financial Ledger & Immutability (`0006_billing_packages.sql`)
- **Integer Halala Accounting:** All monetary columns (`unit_price_halala`, `subtotal_halala`, `discount_halala`, `vat_halala`, `total_halala`, `paid_halala`, `amount_halala`, `basis_halala`, `commission_halala`, closeout totals/variances) are stored as exact integer halalas (`1 SAR = 100 halalas`) to guarantee zero floating-point drift across both `0%` (Saudi citizen medical exemption) and `15%` VAT invoices.
- **Strict Append-Only Ledgers:** `REVOKE DELETE FROM authenticated` + `BEFORE UPDATE OR DELETE` immutability triggers forbid deleting invoices, items, payments, redemptions, closeouts, or commission entries. Issued invoices only permit `paid_halala` and `status` transitions via atomic RPCs (`issue_clinic_invoice`, `record_invoice_payment`, `issue_credit_note`, `redeem_package_session`); refunds always create a linked `credit_note` and an automatic negative commission `reversal` entry.
- **Saudi ZATCA Phase 1 TLV QR (`src/lib/billing/zatca.ts`):** Encodes Tags 1–5 (Seller Name, 15-digit VAT Number, ISO Timestamp, Total with VAT, VAT Total) using strict UTF-8 byte lengths (`TextEncoder` / `Uint8Array`) so Arabic clinic names conform exactly to ZATCA Phase 1 TLV decoding, rendered locally via `LocalQrCanvas`.
- **Financial RBAC Isolation:** `doctor` is strictly denied (`403`) across UI, Route Guard, Print Invoice Route, Server Actions, and PostgreSQL RLS. Only `clinic_owner` (and `super_admin`) may manage billing settings, `service_catalog`, discounts, `credit_note` refunds, and `doctor_commission_entries` settlement.

---

## 10. Phase 6 Architecture Details (Modules 5 & 6: `auto_recall` & `smart_reviews`)

### Database Schema, Immutability & Controlled Automation (`0007_auto_recall_and_smart_reviews.sql`)
- **Module 5 (`auto_recall`):**
  - `public.clinic_recall_rules`: Clinic-scoped periodic follow-up rules (`post_visit_checkin`, `laser_touchup`, `dental_cleaning`, `routine_recall`, `custom`, delay `1..730` days, Arabic templates with `{{patient_name}}`, `{{clinic_name}}`, `{{doctor_name}}`). Managed strictly by `clinic_owner` / `super_admin`.
  - `public.recall_tasks`: Deduplicated follow-up queue (partial unique indexes on `(clinic_id, rule_id, source_appointment_id)` and `(clinic_id, rule_id, source_invoice_id)`) accessible to `clinic_owner`, `receptionist`, and `super_admin` (`doctor` denied across all layers).
- **Module 6 (`smart_reviews`):**
  - `public.clinic_review_settings`: Stores validated HTTPS `google_review_url`, `positive_threshold` (`4` or `5`), `auto_send_after_paid_invoice`, Arabic welcome message, and a rotatable unguessable `nfc_qr_token` UUID for reception counter stands.
  - `public.review_invites`: Post-invoice & manual WhatsApp single-use review invitations (`UNIQUE (clinic_id, invoice_id)` deduplication) with Meta Cloud API / Sandbox status tracking.
  - `public.review_responses`: Immutable patient review & complaint ledger. `REVOKE DELETE FROM authenticated` + `trg_review_responses_immutable_core` trigger permanently forbid deleting responses or mutating `rating`, `routed_to`, `comment`, `contact_phone_optional`, `source`, `invite_id`, `patient_id`, or `doctor_id`. Only `clinic_owner` / `super_admin` may update `resolution_status`, `manager_notes`, `resolved_by`, and `resolved_at`.
- **Fail-Safe Cross-Module Hooks (`src/lib/automation/hooks.ts`):**
  - Appointment completion (`appointments_whatsapp`) triggers `triggerAutoRecallForCompletedVisit`; full invoice payment (`billing_packages`) triggers both `triggerAutoRecallForCompletedVisit` and `triggerSmartReviewForPaidInvoice`.
  - Hooks check `getClinicEffectiveModules(clinicId)` first, run inside non-throwing `try/catch` blocks, and delegate to controlled `SECURITY DEFINER` RPCs (`enqueue_auto_recall_for_visit`, `enqueue_smart_review_for_invoice`, `mark_review_invite_dispatched`) so disabled modules never block core workflows and `doctor`/`receptionist` roles never gain direct RLS access to restricted tables.
- **Zero-PII Public Review Router (`/review/[token]` & `/api/public/review/[token]`):**
  - Powered exclusively by `get_public_review_context(uuid)` and `submit_public_review(uuid, integer, text, text)` RPCs granted to `anon`. Never exposes patient PII or clinic/patient UUIDs.
  - Ratings meeting `positive_threshold` with a valid HTTPS Google Review URL return `routed_to: 'google_maps'` + redirect CTA; lower ratings (or unconfigured Google URLs) route strictly to `internal_inbox` (`google_review_url: null`).
  - Reception NFC/QR stand cards render QR codes 100% locally via `LocalQrCanvas` (`qrcode`).

---

## 11. Phase 7 Architecture Details (Final Security Hardening & Go-Live Posture)

### Forward Database Hardening (`0008_security_hardening.sql`)
- **Cross-Tenant IDOR & Replay Hardening:** Hardened `enqueue_auto_recall_for_visit`, `enqueue_smart_review_for_invoice`, and `mark_review_invite_dispatched` to verify strict tenant ownership of source appointments/invoices/doctors, enforce `is_clinic_module_enabled(target_clinic_id, 'smart_reviews') = true`, and restrict dispatch updates to `pending` rows only.
- **Credit-Note Package Reconciliation:** Upgraded `issue_credit_note` to automatically cancel active `patient_packages` provisioned by a refunded invoice (`status = 'cancelled'`) and log `cancelled_packages_count` into `audit_logs`.
- **Clinic Security Policies & RLS Posture Verification:** Added `public.clinic_security_policies` (configurable idle timeout `5..30` minutes defaulting to `10` minutes, strict RLS + FORCE RLS) and `public.audit_rls_posture()` (`super_admin` / `service_role` only, returning `0` rows when all `public.*` tables enforce RLS + FORCE RLS).

### Session, Auth, Transport & Abuse Controls
- **10-Minute Reception Idle Auto-Lock (`src/components/security/IdleSessionLock.tsx`):** Tracks throttled user interaction + wall-clock `Date.now()` comparisons resilient to laptop sleep/tab suspension, persists lock state in `sessionStorage` so browser refresh cannot bypass it, masks all clinical/financial screens behind an opaque blurred dialog, and verifies password unlock via a stateless anon client (preserving AAL2 cookies) while logging `security.session_locked` / `security.session_unlocked`.
- **2FA / TOTP MFA & AAL2 Enforcement (`/security/mfa`, `/login/mfa`, `src/lib/supabase/middleware.ts`):** Native Supabase Auth TOTP enrollment with local QR canvas rendering (`qrcode`), verification before factor unenrollment, mandatory AAL2 step-up challenge for enrolled users, and optional `ENFORCE_PRIVILEGED_MFA=true` policy for `super_admin` and `clinic_owner`.
- **Strict HTTP Security Headers & Sliding-Window Rate Limiting:** Enforces `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, production `HSTS`, `Cache-Control: no-store, private` on clinic/admin APIs, and production CSP with zero `unsafe-eval`. Public queue, review, confirmation, and login endpoints enforce per-IP rate limits (in-memory + optional Upstash Redis REST) returning HTTP `429` with `Retry-After`.
- **Production Runbook:** See [DEPLOYMENT_AND_SECURITY.md](file:///c:/مشاريع%20mit/مشروع%20المستشفيات%20والعيادات/docs/DEPLOYMENT_AND_SECURITY.md) for Vercel deployment, Cloudflare WAF expressions, live isolation verification (`scripts/verify-live-isolation.mjs`), and Saudi PDPL data residency migration.
