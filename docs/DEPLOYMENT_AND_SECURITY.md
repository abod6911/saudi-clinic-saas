# Production Deployment, Cloudflare WAF & Saudi PDPL Security Runbook
# دليل النشر الإنتاجي وجدار الحماية (Cloudflare WAF) والامتثال لنظام حماية البيانات الشخصية السعودي (PDPL)

This runbook provides the exact operational steps required to deploy, verify, harden, and onboard Saudi medical clinics onto the **Saudi Medical Clinic SaaS Platform**.

---

## 1. Database Migrations (`0001`–`0008`) & Super Admin Bootstrap

### A. Apply All Migrations Strictly in Order
Execute the following 8 migrations in order against your Supabase PostgreSQL instance (via Supabase SQL Editor or `supabase db push`):

1. `supabase/migrations/0001_core_multitenant_modular.sql` — Multi-tenant core, plans, overrides, memberships, immutable `audit_logs`, base RLS.
2. `supabase/migrations/0002_seed_plans.sql` — Seeds commercial plans (`starter`, `growth`, `pro`, `custom`).
3. `supabase/migrations/0003_patients_doctors_appointments.sql` — Patients, doctors, overlap-protected appointments, waitlist, WhatsApp reminders, Zero-PII `/confirm/[token]` RPCs.
4. `supabase/migrations/0004_live_queue.sql` — Rotatable Zero-PII TV queue boards, atomic sequential ticketing & call-next RPCs.
5. `supabase/migrations/0005_smart_emr.sql` — Encrypted EMR profiles/encounters/prescriptions/attachments, private `clinic-emr-media` bucket + Storage RLS, 4-layer receptionist lockout.
6. `supabase/migrations/0006_billing_packages.sql` — Halala-exact ZATCA Phase 1 invoices, credit notes, packages, partial payments, closeouts, doctor commissions.
7. `supabase/migrations/0007_auto_recall_and_smart_reviews.sql` — Auto recall rules/tasks, NFC/QR review settings, immutable complaint inbox, Zero-PII `/review/[token]` RPCs.
8. `supabase/migrations/0008_security_hardening.sql` — Hardened Phase 6 automation RPCs, credit-note package cancellation reconciliation, `clinic_security_policies`, and `public.audit_rls_posture()`.

### B. Bootstrap the First `super_admin` User
1. Create your admin user in **Supabase Dashboard → Authentication → Users** (with a strong unique password and verified email).
2. Grant `super_admin` exclusively in server-controlled `raw_app_meta_data` (NEVER `user_metadata`):
   ```sql
   UPDATE auth.users
   SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "super_admin"}'::jsonb
   WHERE email = 'admin@yourdomain.sa';
   ```
3. Immediately sign in at `/login` and enroll TOTP 2FA at `/security/mfa`.

### C. Verify Live Cross-Tenant RLS Isolation (Staging / Pre-Go-Live)
Run the standalone verification script against your staging Supabase project before onboarding any real clinic:
```bash
SUPABASE_URL=https://<project-ref>.supabase.co \
SUPABASE_ANON_KEY=<anon-key> \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
node scripts/verify-live-isolation.mjs
```
Expected output:
- `public.audit_rls_posture()` returns **`0` unprotected tables**.
- Clinic A receives **`0` rows** across `patients`, `doctors`, `appointments`, `emr_patient_profiles`, `invoices`, `review_responses`, and `recall_tasks` belonging to Clinic B.
- Anonymous client is denied direct `SELECT` on `public.patients`.
- All temporary QA fixtures are deleted automatically.

---

## 2. Environment Variables Checklist (`.env.example`)

| Variable | Scope | Required? | Purpose |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (Client + Server) | **Yes** | Supabase project HTTPS URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (Client + Server) | **Yes** | Supabase Publishable/Anon key (strictly governed by RLS) |
| `NEXT_PUBLIC_APP_URL` | Public (Client + Server) | **Yes** | Canonical production HTTPS URL (e.g. `https://app.yourdomain.sa`) |
| `EMR_ENCRYPTION_KEY` | **Server-Only (NEVER `NEXT_PUBLIC_`)** | **Yes** | 32-byte AES-256-GCM key (`openssl rand -hex 32`). Back up securely in a KMS/vault! Losing it renders encrypted EMR text unrecoverable. |
| `ENFORCE_PRIVILEGED_MFA` | **Server-Only** | Recommended (`true` in prod) | Redirects unenrolled `super_admin` & `clinic_owner` accounts to `/security/mfa?required=1` |
| `WHATSAPP_ACCESS_TOKEN` | **Server-Only** | Optional (Sandbox if blank) | Meta WhatsApp Business Cloud API permanent system user token |
| `WHATSAPP_PHONE_NUMBER_ID` | **Server-Only** | Optional (Sandbox if blank) | Meta WhatsApp Phone Number ID |
| `UPSTASH_REDIS_REST_URL` | **Server-Only** | Recommended in multi-instance prod | Distributed sliding-window rate limiter store |
| `UPSTASH_REDIS_REST_TOKEN` | **Server-Only** | Recommended in multi-instance prod | Upstash REST bearer token |
| `SUPABASE_SERVICE_ROLE_KEY` | **CLI/Scripts Only** | **NOT used in `src/`** | Used strictly by offline admin/verification scripts (`scripts/verify-live-isolation.mjs`) |

> **Critical Invariant:** Never add `SUPABASE_SERVICE_ROLE_KEY`, `EMR_ENCRYPTION_KEY`, `WHATSAPP_ACCESS_TOKEN`, or `UPSTASH_REDIS_REST_TOKEN` with a `NEXT_PUBLIC_` prefix.

---

## 3. Vercel Production Deployment Checklist

1. **Project Import & Branch Protection:**
   - Connect the GitHub repo to Vercel with `main` as Production branch.
   - Set **Node.js Version** to `22.x` or `24.x` LTS.
   - Confirm Build Command is `npm run build` and Install Command is `npm ci`.
2. **Environment Scoping:**
   - Set **Production** secrets independently from **Preview** environments (use separate `EMR_ENCRYPTION_KEY` and staging Supabase project for Preview deployments).
   - Enable `ENFORCE_PRIVILEGED_MFA=true` in Production after bootstrapping your `super_admin` TOTP factor.
3. **Verify HTTP Security Headers Live:**
   After deployment, inspect response headers (`curl -I https://app.yourdomain.sa`):
   - `X-Frame-Options: DENY`
   - `X-Content-Type-Options: nosniff`
   - `Referrer-Policy: no-referrer`
   - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
   - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
   - `Content-Security-Policy` present with `frame-ancestors 'none'` and **zero** `unsafe-eval`.
4. **Automated Scheduled Dispatch (Optional Cron):**
   - For hands-free WhatsApp reminders (`/api/clinics/[slug]/modules/appointments_whatsapp/reminders/dispatch`) and recall dispatch (`/api/clinics/[slug]/modules/auto_recall/dispatch`), clinic staff can trigger 1-click dispatch directly from the UI, or you can attach a dedicated authenticated scheduler worker running every 15 minutes during Saudi business hours (`08:00–22:00 Asia/Riyadh`).

---

## 4. Cloudflare WAF, TLS & Rate-Limiting Rules

Place Cloudflare in front of your custom domain (`app.yourdomain.sa`) with **Proxy (Orange Cloud)** enabled:

1. **SSL/TLS & Transport Hardening:**
   - SSL/TLS encryption mode: **Full (Strict)**
   - Minimum TLS Version: **TLS 1.3** (or TLS 1.2 minimum with TLS 1.3 enabled)
   - Always Use HTTPS: **ON**
   - Automatic HTTPS Rewrites: **ON**
   - HSTS: **Enabled** (Max-Age 12 months, Include Subdomains)
   - Bot Fight Mode / Super Bot Fight Mode: **ON**
2. **Custom WAF Rules (Cloudflare Security → WAF → Custom Rules):**
   - **Rule 1 — Optional GCC/Saudi Geo-Restriction for `/admin`:**
     ```text
     (http.request.uri.path starts_with "/admin") and not (ip.geoip.country in {"SA" "AE" "KW" "BH" "QA" "OM"})
     ```
     Action: `Managed Challenge` (or `Block` if platform operators only connect from GCC/VPN).
   - **Rule 2 — Block Common Scanner/Exploit Probes:**
     ```text
     (http.request.uri.path contains ".env") or (http.request.uri.path contains "wp-login") or (http.request.uri.path contains "phpmyadmin")
     ```
     Action: `Block`.
3. **Edge Rate Limiting Rules (Complementing Application Rate Limiter):**
   - **Auth Brute-Force Shield (`/login` & `/login/mfa`):**
     Expression: `(http.request.uri.path in {"/login" "/login/mfa"}) and (http.request.method eq "POST")`
     Threshold: `10 requests / 1 minute` per IP → Action: `Block` (60s).
   - **Public Review & Confirmation Shield (`/api/public/review/*`, `/confirm/*`):**
     Expression: `(http.request.uri.path starts_with "/api/public/review/") or (http.request.uri.path starts_with "/confirm/")`
     Threshold: `20 requests / 1 minute` per IP → Action: `Managed Challenge`.
   - **Public Queue TV & Tracker (`/api/public/queue/*`):**
     Expression: `http.request.uri.path starts_with "/api/public/queue/"`
     Threshold: `90 requests / 1 minute` per IP → Action: `Block` (30s) (accommodates multiple patients sharing clinic guest Wi-Fi NAT).

---

## 5. Saudi PDPL Data Residency Migration Path (مسار توطين البيانات داخل المملكة)

> **التنبيه التنظيمي (PDPL / SDAIA):** قبل استقبال بيانات مرضى حقيقية داخل المملكة العربية السعودية، يجب استضافة قاعدة بيانات المرضى وملفات الأشعة/الصور الطبية (`clinic-emr-media`) داخل مراكز بيانات معتمدة داخل المملكة (الرياض / جدة / الدمام).

### Recommended In-Kingdom Cloud Regions
- **Google Cloud Region `me-central2` (Dammam, Saudi Arabia)**
- **Oracle Cloud Infrastructure `me-jeddah-1` / `me-riyadh-1`**
- **Alibaba Cloud Saudi Arabia (Riyadh)** / **STC Cloud**

### Step-by-Step Residency Migration (Zero Code Changes Required)
Because this platform relies exclusively on standard PostgreSQL + Supabase Auth/Storage/Realtime protocols (with zero vendor-locked edge functions):
1. Provision a hardened VM or Kubernetes cluster inside **Dammam / Riyadh / Jeddah** with encrypted block storage (AES-256) and private VPC networking.
2. Deploy **Self-Hosted Supabase** (Docker Compose / Helm) backed by managed in-Kingdom PostgreSQL 15+ with automated **PITR (Point-in-Time Recovery)** and encrypted daily off-site snapshots (retained within KSA).
3. Apply `0001` through `0008` SQL migrations in exact order and run `node scripts/verify-live-isolation.mjs`.
4. Point `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel Production to your in-Kingdom Supabase endpoint (e.g. `https://db.yourdomain.sa` proxied via Cloudflare).
5. Verify **backup restoration quarterly** into an isolated staging DB and confirm `EMR_ENCRYPTION_KEY` recovery procedures using your organization's KMS/HSM.
6. Maintain a **Record of Processing Activities (RoPA)** referencing immutable `public.audit_logs` exports for PDPL compliance audits.

---

## 6. Pre-Sale Clinic Onboarding Checklist (قائمة تفعيل عيادة جديدة)

1. **Create Tenant (`/admin`):**
   - Add clinic name, unique lowercase slug, medical specialty (`dental`, `dermatology`, `general`, `poly`), and initial plan (`Starter`, `Growth`, `Pro`, or `Custom`).
   - Adjust individual module overrides (`appointments_whatsapp`, `live_queue`, `smart_emr`, `billing_packages`, `auto_recall`, `smart_reviews`) as agreed in the commercial contract.
2. **Provision Clinic Staff Accounts:**
   - Create `clinic_owner`, `doctor`, and `receptionist` accounts in Supabase Auth and link them via `clinic_memberships`.
   - Enroll **2FA (TOTP)** on the `clinic_owner` account at `/security/mfa` and set clinic idle auto-lock timeout (`5–10` minutes for shared reception desks).
3. **Configure Operational Modules:**
   - Add doctors (with slot durations & commission percentages) under `/clinic/[slug]/doctors`.
   - If `billing_packages` is enabled: enter legal Arabic/English clinic name, 15-digit Saudi VAT number, CR number, and `service_catalog` items/packages.
   - If `live_queue` is enabled: open `/queue/tv/<board_token>` on the waiting room Smart TV.
   - If `auto_recall` is enabled: click **"إضافة القواعد الافتراضية (3 / 14 / 90 / 180 يوم)"** and customize Arabic templates.
   - If `smart_reviews` is enabled: save the clinic's HTTPS Google Maps review link, print the local QR reception stand card, and program the copyable `/review/<nfc_qr_token>` URL onto the counter NFC tag (`NTAG215`).
4. **Verify Role Isolation Before Handover:**
   - Use `/admin/preview/[slug]` to confirm:
     - `receptionist` sees ZERO access to `smart_emr`, `smart_reviews`, or `audit_logs`.
     - `doctor` sees ZERO access to `billing_packages`, `auto_recall`, `smart_reviews`, or `audit_logs`.
