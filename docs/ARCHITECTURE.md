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
| **Phase 2** | `appointments_whatsapp`: Multi-doctor Arabic/Hijri-aware booking engine, slot rules, and WhatsApp Business API confirmation/reminder webhooks | Planned |
| **Phase 3** | `live_queue`: Real-time Supabase Realtime waiting room display (TV mode), ticket calling, and room assignment | Planned |
| **Phase 4** | `smart_emr`: Specialty-tailored EMR templates (Dental charting, Dermatology/Laser session logs, Physiotherapy plans) with encrypted attachments | Planned |
| **Phase 5** | `billing_packages`: Treatment bundles/sessions ledger, Saudi VAT calculation, and ZATCA Phase 2 e-invoicing integration | Planned |
| **Phase 6** | `auto_recall` & `smart_reviews`: Automated recall campaigns, post-visit satisfaction routing, and Google Maps review growth workflows | Planned |
| **Phase 7** | Production Hardening: NPHIES readiness, SOC/PDPL compliance tooling, automated backups, observability, and performance audits | Planned |
