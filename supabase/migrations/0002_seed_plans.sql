-- ==============================================================================
-- Migration: 0002_seed_plans.sql
-- Purpose:   Seed the 4 authoritative SaaS plans (starter, growth, pro, custom)
--            with exact 6-module default configurations.
-- ==============================================================================

INSERT INTO public.plans (
  code,
  name_ar,
  name_en,
  monthly_price_sar,
  default_modules,
  limits,
  is_active
)
VALUES
  (
    'starter',
    'الباقة الأساسية',
    'Starter',
    499,
    '{
      "appointments_whatsapp": true,
      "live_queue": true,
      "smart_emr": false,
      "billing_packages": false,
      "auto_recall": false,
      "smart_reviews": false
    }'::jsonb,
    '{
      "max_doctors": 3,
      "max_staff": 5,
      "max_monthly_reminders": 500
    }'::jsonb,
    true
  ),
  (
    'growth',
    'باقة النمو',
    'Growth',
    999,
    '{
      "appointments_whatsapp": true,
      "live_queue": true,
      "smart_emr": true,
      "billing_packages": true,
      "auto_recall": false,
      "smart_reviews": false
    }'::jsonb,
    '{
      "max_doctors": 8,
      "max_staff": 15,
      "max_monthly_reminders": 2000
    }'::jsonb,
    true
  ),
  (
    'pro',
    'الباقة الاحترافية',
    'Pro',
    1699,
    '{
      "appointments_whatsapp": true,
      "live_queue": true,
      "smart_emr": true,
      "billing_packages": true,
      "auto_recall": true,
      "smart_reviews": true
    }'::jsonb,
    '{
      "max_doctors": 25,
      "max_staff": 50,
      "max_monthly_reminders": 10000
    }'::jsonb,
    true
  ),
  (
    'custom',
    'باقة مخصصة',
    'Custom',
    0,
    '{
      "appointments_whatsapp": false,
      "live_queue": false,
      "smart_emr": false,
      "billing_packages": false,
      "auto_recall": false,
      "smart_reviews": false
    }'::jsonb,
    '{
      "max_doctors": 50,
      "max_staff": 100,
      "max_monthly_reminders": 25000
    }'::jsonb,
    true
  )
ON CONFLICT (code) DO UPDATE
SET
  name_ar = EXCLUDED.name_ar,
  name_en = EXCLUDED.name_en,
  monthly_price_sar = EXCLUDED.monthly_price_sar,
  default_modules = EXCLUDED.default_modules,
  limits = EXCLUDED.limits,
  is_active = EXCLUDED.is_active,
  updated_at = now();
