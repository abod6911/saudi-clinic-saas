-- ==============================================================================
-- Migration: 0004_live_queue.sql
-- Purpose:   Phase 3 — Module 2 (`live_queue`):
--            Rotatable TV Queue Boards, Atomic Sequential Queue Tickets,
--            Layer-3 Module-Gated RLS, Atomic Issue/Call-Next RPCs,
--            and Strict Zero-PII Public TV & Patient QR Tracker RPCs.
-- ==============================================================================
-- Audit Note (0001 vs 0003):
--   - public.audit_logs in 0001 ALREADY allows actor_role = 'system' and nullable
--     actor_user_id for public token RPC auditing.
--   - 0003 ALREADY declares CREATE EXTENSION IF NOT EXISTS btree_gist.
--   - No breaking schema mismatch exists between 0001 and 0003.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------------------------

CREATE TABLE public.clinic_queue_boards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL UNIQUE REFERENCES public.clinics(id) ON DELETE CASCADE,
  board_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  is_active boolean NOT NULL DEFAULT true,
  display_title_ar text,
  rotated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.queue_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  queue_date date NOT NULL,
  ticket_number integer NOT NULL CHECK (ticket_number > 0),
  ticket_code text NOT NULL CHECK (char_length(trim(ticket_code)) BETWEEN 3 AND 20),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'urgent')),
  status text NOT NULL DEFAULT 'waiting' CHECK (
    status IN ('waiting', 'called', 'in_room', 'completed', 'skipped', 'cancelled')
  ),
  room_label text CHECK (
    room_label IS NULL OR char_length(trim(room_label)) BETWEEN 1 AND 60
  ),
  public_tracking_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  called_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT queue_tickets_clinic_date_number_unique UNIQUE (
    clinic_id,
    queue_date,
    ticket_number
  )
);

-- ------------------------------------------------------------------------------
-- 2. Indexes
-- ------------------------------------------------------------------------------

CREATE UNIQUE INDEX idx_queue_tickets_active_appointment_unique
  ON public.queue_tickets (appointment_id)
  WHERE appointment_id IS NOT NULL
    AND status IN ('waiting', 'called', 'in_room');

CREATE INDEX idx_queue_tickets_clinic_date_status
  ON public.queue_tickets (clinic_id, queue_date, status);

CREATE INDEX idx_queue_tickets_doctor_waiting_order
  ON public.queue_tickets (
    clinic_id,
    doctor_id,
    queue_date,
    (priority = 'urgent') DESC,
    checked_in_at ASC,
    ticket_number ASC
  )
  WHERE status = 'waiting';

CREATE INDEX idx_queue_tickets_clinic_doctor_active
  ON public.queue_tickets (clinic_id, doctor_id, queue_date)
  WHERE status IN ('called', 'in_room');

-- ------------------------------------------------------------------------------
-- 3. Timestamp & Cross-Tenant Integrity Triggers
-- ------------------------------------------------------------------------------

CREATE TRIGGER trg_clinic_queue_boards_updated_at
  BEFORE UPDATE ON public.clinic_queue_boards
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_queue_tickets_updated_at
  BEFORE UPDATE ON public.queue_tickets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_queue_ticket_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_doctor_clinic uuid;
  v_patient_clinic uuid;
  v_appt_clinic uuid;
BEGIN
  SELECT clinic_id INTO v_doctor_clinic FROM public.doctors WHERE id = NEW.doctor_id;
  IF v_doctor_clinic IS NULL OR v_doctor_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant queue doctor reference denied'
      USING ERRCODE = '42501';
  END IF;

  SELECT clinic_id INTO v_patient_clinic FROM public.patients WHERE id = NEW.patient_id;
  IF v_patient_clinic IS NULL OR v_patient_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant queue patient reference denied'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.appointment_id IS NOT NULL THEN
    SELECT clinic_id INTO v_appt_clinic FROM public.appointments WHERE id = NEW.appointment_id;
    IF v_appt_clinic IS NULL OR v_appt_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant queue appointment reference denied'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_queue_tickets_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.queue_tickets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_queue_ticket_tenant_integrity();

-- ------------------------------------------------------------------------------
-- 4. Table Privileges (100% Locked Against anon Direct Access)
-- ------------------------------------------------------------------------------

REVOKE ALL ON public.clinic_queue_boards FROM anon;
REVOKE ALL ON public.queue_tickets FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_queue_boards TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.queue_tickets TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. Enable & FORCE Row Level Security
-- ------------------------------------------------------------------------------

ALTER TABLE public.clinic_queue_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_queue_boards FORCE ROW LEVEL SECURITY;

ALTER TABLE public.queue_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.queue_tickets FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 6. Strict Layer-3 Module-Gated RLS Policies (TO authenticated)
-- ------------------------------------------------------------------------------

-- === clinic_queue_boards ===
CREATE POLICY queue_boards_select_module_gated
  ON public.clinic_queue_boards
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY queue_boards_insert_owner_module_gated
  ON public.clinic_queue_boards
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY queue_boards_update_owner_module_gated
  ON public.clinic_queue_boards
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY queue_boards_delete_owner_module_gated
  ON public.clinic_queue_boards
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === queue_tickets ===
-- Note: doctor and receptionist have NO DELETE policy (cancellations use status transitions).
CREATE POLICY queue_tickets_select_module_gated
  ON public.queue_tickets
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY queue_tickets_insert_module_gated
  ON public.queue_tickets
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY queue_tickets_update_module_gated
  ON public.queue_tickets
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY queue_tickets_delete_owner_module_gated
  ON public.queue_tickets
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'live_queue') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- ------------------------------------------------------------------------------
-- 7. Atomic Clinic RPCs (SECURITY DEFINER, SET search_path = public)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.issue_queue_ticket(
  target_clinic_id uuid,
  target_doctor_id uuid,
  target_patient_id uuid,
  target_queue_date date,
  target_appointment_id uuid DEFAULT NULL,
  target_priority text DEFAULT 'normal',
  target_room_label text DEFAULT NULL
)
RETURNS public.queue_tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_role text;
  v_next_number integer;
  v_ticket_code text;
  v_clean_room text;
  v_inserted public.queue_tickets;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF target_priority NOT IN ('normal', 'urgent') THEN
    RAISE EXCEPTION 'Invalid priority value' USING ERRCODE = '22023';
  END IF;

  IF public.is_clinic_module_enabled(target_clinic_id, 'live_queue') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'live_queue module is not enabled for this clinic'
      USING ERRCODE = '42501';
  END IF;

  IF public.auth_is_super_admin() THEN
    v_actor_role := 'super_admin';
  ELSE
    SELECT cm.role
    INTO v_actor_role
    FROM public.clinic_memberships cm
    WHERE cm.clinic_id = target_clinic_id
      AND cm.user_id = v_uid
      AND cm.is_active = true
      AND cm.role IN ('clinic_owner', 'doctor', 'receptionist')
    LIMIT 1;

    IF v_actor_role IS NULL THEN
      RAISE EXCEPTION 'Forbidden: caller is not an active member of this clinic'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Serialize ticket numbering per (clinic_id, queue_date) to eliminate race conditions.
  PERFORM pg_advisory_xact_lock(
    hashtext(target_clinic_id::text || ':' || target_queue_date::text)
  );

  -- Ensure rotatable TV board record exists for this clinic.
  INSERT INTO public.clinic_queue_boards (clinic_id)
  VALUES (target_clinic_id)
  ON CONFLICT (clinic_id) DO NOTHING;

  SELECT COALESCE(MAX(qt.ticket_number), 0) + 1
  INTO v_next_number
  FROM public.queue_tickets qt
  WHERE qt.clinic_id = target_clinic_id
    AND qt.queue_date = target_queue_date;

  v_ticket_code := 'Q-' || lpad(
    v_next_number::text,
    GREATEST(3, char_length(v_next_number::text)),
    '0'
  );

  v_clean_room := NULLIF(trim(COALESCE(target_room_label, '')), '');

  INSERT INTO public.queue_tickets (
    clinic_id,
    doctor_id,
    patient_id,
    appointment_id,
    queue_date,
    ticket_number,
    ticket_code,
    priority,
    status,
    room_label,
    checked_in_at,
    created_by
  ) VALUES (
    target_clinic_id,
    target_doctor_id,
    target_patient_id,
    target_appointment_id,
    target_queue_date,
    v_next_number,
    v_ticket_code,
    target_priority,
    'waiting',
    v_clean_room,
    now(),
    v_uid
  )
  RETURNING * INTO v_inserted;

  -- Optional sync with appointments_whatsapp when checked in from a scheduled appointment.
  IF target_appointment_id IS NOT NULL
     AND public.is_clinic_module_enabled(target_clinic_id, 'appointments_whatsapp') = true THEN
    UPDATE public.appointments
    SET status = 'waiting'
    WHERE id = target_appointment_id
      AND clinic_id = target_clinic_id
      AND status = 'scheduled';
  END IF;

  INSERT INTO public.audit_logs (
    clinic_id,
    actor_user_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    metadata
  ) VALUES (
    target_clinic_id,
    v_uid,
    v_actor_role,
    'queue.ticket_issued',
    'queue_ticket',
    v_inserted.id::text,
    jsonb_build_object(
      'ticketCode', v_inserted.ticket_code,
      'doctorId', target_doctor_id,
      'priority', target_priority,
      'appointmentId', target_appointment_id,
      'queueDate', target_queue_date
    )
  );

  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.call_next_queue_ticket(
  target_clinic_id uuid,
  target_doctor_id uuid,
  target_queue_date date,
  target_room_label text DEFAULT NULL,
  auto_complete_current boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_role text;
  v_now timestamptz := now();
  v_clean_room text := NULLIF(trim(COALESCE(target_room_label, '')), '');
  v_prev_ticket RECORD;
  v_completed_prev_id uuid := NULL;
  v_next_ticket public.queue_tickets;
  v_appt_module_enabled boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF public.is_clinic_module_enabled(target_clinic_id, 'live_queue') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'live_queue module is not enabled for this clinic'
      USING ERRCODE = '42501';
  END IF;

  IF public.auth_is_super_admin() THEN
    v_actor_role := 'super_admin';
  ELSE
    SELECT cm.role
    INTO v_actor_role
    FROM public.clinic_memberships cm
    WHERE cm.clinic_id = target_clinic_id
      AND cm.user_id = v_uid
      AND cm.is_active = true
      AND cm.role IN ('clinic_owner', 'doctor', 'receptionist')
    LIMIT 1;

    IF v_actor_role IS NULL THEN
      RAISE EXCEPTION 'Forbidden: caller is not an active member of this clinic'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  v_appt_module_enabled := public.is_clinic_module_enabled(
    target_clinic_id,
    'appointments_whatsapp'
  );

  -- Auto-complete current called / in_room ticket(s) for this doctor if requested.
  IF auto_complete_current THEN
    FOR v_prev_ticket IN
      SELECT id, appointment_id
      FROM public.queue_tickets
      WHERE clinic_id = target_clinic_id
        AND doctor_id = target_doctor_id
        AND queue_date = target_queue_date
        AND status IN ('in_room', 'called')
      FOR UPDATE
    LOOP
      UPDATE public.queue_tickets
      SET
        status = 'completed',
        completed_at = v_now
      WHERE id = v_prev_ticket.id;

      v_completed_prev_id := v_prev_ticket.id;

      IF v_prev_ticket.appointment_id IS NOT NULL AND v_appt_module_enabled = true THEN
        UPDATE public.appointments
        SET status = 'completed'
        WHERE id = v_prev_ticket.appointment_id
          AND clinic_id = target_clinic_id
          AND status IN ('waiting', 'in_progress');
      END IF;
    END LOOP;
  END IF;

  -- Atomically claim next waiting ticket (urgent first, then earliest check-in, then ticket_number).
  SELECT *
  INTO v_next_ticket
  FROM public.queue_tickets
  WHERE clinic_id = target_clinic_id
    AND doctor_id = target_doctor_id
    AND queue_date = target_queue_date
    AND status = 'waiting'
  ORDER BY
    (priority = 'urgent') DESC,
    checked_in_at ASC,
    ticket_number ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF NOT FOUND THEN
    IF v_completed_prev_id IS NOT NULL THEN
      INSERT INTO public.audit_logs (
        clinic_id,
        actor_user_id,
        actor_role,
        action,
        entity_type,
        entity_id,
        metadata
      ) VALUES (
        target_clinic_id,
        v_uid,
        v_actor_role,
        'queue.ticket_completed_queue_empty',
        'queue_ticket',
        v_completed_prev_id::text,
        jsonb_build_object('doctorId', target_doctor_id, 'queueDate', target_queue_date)
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', false,
      'code', 'QUEUE_EMPTY',
      'ticket', NULL,
      'completed_previous_id', v_completed_prev_id,
      'message_ar', 'لا يوجد مراجعون في قائمة الانتظار حالياً لهذا الطبيب.'
    );
  END IF;

  UPDATE public.queue_tickets
  SET
    status = 'called',
    called_at = v_now,
    room_label = COALESCE(v_clean_room, room_label)
  WHERE id = v_next_ticket.id
  RETURNING * INTO v_next_ticket;

  IF v_next_ticket.appointment_id IS NOT NULL AND v_appt_module_enabled = true THEN
    UPDATE public.appointments
    SET status = 'in_progress'
    WHERE id = v_next_ticket.appointment_id
      AND clinic_id = target_clinic_id
      AND status IN ('scheduled', 'waiting');
  END IF;

  INSERT INTO public.audit_logs (
    clinic_id,
    actor_user_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    metadata
  ) VALUES (
    target_clinic_id,
    v_uid,
    v_actor_role,
    'queue.ticket_called_next',
    'queue_ticket',
    v_next_ticket.id::text,
    jsonb_build_object(
      'ticketCode', v_next_ticket.ticket_code,
      'doctorId', target_doctor_id,
      'roomLabel', v_next_ticket.room_label,
      'completedPreviousId', v_completed_prev_id
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'CALLED',
    'ticket', to_jsonb(v_next_ticket),
    'completed_previous_id', v_completed_prev_id,
    'message_ar', 'تم النداء على التذكرة ' || v_next_ticket.ticket_code || ' بنجاح.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.issue_queue_ticket(uuid, uuid, uuid, date, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_queue_ticket(uuid, uuid, uuid, date, uuid, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.call_next_queue_ticket(uuid, uuid, date, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.call_next_queue_ticket(uuid, uuid, date, text, boolean) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 8. Zero-PII Public RPCs (Waiting Room TV & Patient Mobile QR Tracker)
--    STRICTLY ZERO PII: Never returns patient names, phones, national IDs, or UUIDs.
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_public_queue_board(
  target_board_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_board RECORD;
  v_today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_active_calls jsonb;
  v_waiting_tickets jsonb;
  v_waiting_count integer;
BEGIN
  IF target_board_token IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    b.clinic_id,
    b.display_title_ar,
    b.is_active AS board_active,
    c.name AS clinic_name,
    c.status AS clinic_status,
    COALESCE(
      cfo.is_enabled,
      (p.default_modules ->> 'live_queue')::boolean,
      false
    ) AS module_enabled
  INTO v_board
  FROM public.clinic_queue_boards b
  JOIN public.clinics c ON c.id = b.clinic_id
  JOIN public.plans p ON p.id = c.plan_id
  LEFT JOIN public.clinic_feature_overrides cfo
    ON cfo.clinic_id = c.id
    AND cfo.module_key = 'live_queue'
  WHERE b.board_token = target_board_token
  LIMIT 1;

  IF NOT FOUND
     OR v_board.board_active IS DISTINCT FROM true
     OR v_board.clinic_status <> 'active'
     OR v_board.module_enabled IS DISTINCT FROM true THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'ticket_code', sub.ticket_code,
        'status', sub.status,
        'doctor_name', sub.doctor_name,
        'room_label', sub.room_label,
        'called_at', sub.called_at
      )
      ORDER BY sub.called_at DESC NULLS LAST, sub.ticket_number DESC
    ),
    '[]'::jsonb
  )
  INTO v_active_calls
  FROM (
    SELECT
      qt.ticket_code,
      qt.status,
      d.full_name AS doctor_name,
      qt.room_label,
      qt.called_at,
      qt.ticket_number
    FROM public.queue_tickets qt
    JOIN public.doctors d ON d.id = qt.doctor_id
    WHERE qt.clinic_id = v_board.clinic_id
      AND qt.queue_date = v_today
      AND qt.status IN ('called', 'in_room')
    ORDER BY qt.called_at DESC NULLS LAST, qt.ticket_number DESC
    LIMIT 12
  ) sub;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'ticket_code', sub.ticket_code,
        'priority', sub.priority,
        'doctor_name', sub.doctor_name,
        'checked_in_at', sub.checked_in_at
      )
      ORDER BY (sub.priority = 'urgent') DESC, sub.checked_in_at ASC, sub.ticket_number ASC
    ),
    '[]'::jsonb
  )
  INTO v_waiting_tickets
  FROM (
    SELECT
      qt.ticket_code,
      qt.priority,
      d.full_name AS doctor_name,
      qt.checked_in_at,
      qt.ticket_number
    FROM public.queue_tickets qt
    JOIN public.doctors d ON d.id = qt.doctor_id
    WHERE qt.clinic_id = v_board.clinic_id
      AND qt.queue_date = v_today
      AND qt.status = 'waiting'
    ORDER BY (qt.priority = 'urgent') DESC, qt.checked_in_at ASC, qt.ticket_number ASC
    LIMIT 24
  ) sub;

  SELECT count(*)::integer
  INTO v_waiting_count
  FROM public.queue_tickets qt
  WHERE qt.clinic_id = v_board.clinic_id
    AND qt.queue_date = v_today
    AND qt.status = 'waiting';

  RETURN jsonb_build_object(
    'clinic_name', v_board.clinic_name,
    'display_title_ar', COALESCE(v_board.display_title_ar, 'شاشة الانتظار الذكية'),
    'queue_date', v_today::text,
    'active_calls', v_active_calls,
    'waiting_tickets', v_waiting_tickets,
    'waiting_count', v_waiting_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_public_ticket_status(
  target_tracking_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
  v_people_ahead integer := 0;
  v_estimated_wait integer := 0;
  v_board_token uuid;
BEGIN
  IF target_tracking_token IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    qt.clinic_id,
    qt.doctor_id,
    qt.queue_date,
    qt.ticket_number,
    qt.ticket_code,
    qt.status,
    qt.priority,
    qt.room_label,
    qt.checked_in_at,
    qt.called_at,
    d.full_name AS doctor_name,
    d.slot_duration_minutes,
    c.name AS clinic_name,
    c.status AS clinic_status,
    COALESCE(
      cfo.is_enabled,
      (p.default_modules ->> 'live_queue')::boolean,
      false
    ) AS module_enabled
  INTO v_row
  FROM public.queue_tickets qt
  JOIN public.doctors d ON d.id = qt.doctor_id
  JOIN public.clinics c ON c.id = qt.clinic_id
  JOIN public.plans p ON p.id = c.plan_id
  LEFT JOIN public.clinic_feature_overrides cfo
    ON cfo.clinic_id = c.id
    AND cfo.module_key = 'live_queue'
  WHERE qt.public_tracking_token = target_tracking_token
  LIMIT 1;

  IF NOT FOUND
     OR v_row.clinic_status <> 'active'
     OR v_row.module_enabled IS DISTINCT FROM true THEN
    RETURN NULL;
  END IF;

  IF v_row.status = 'waiting' THEN
    SELECT count(*)::integer
    INTO v_people_ahead
    FROM public.queue_tickets ahead
    WHERE ahead.clinic_id = v_row.clinic_id
      AND ahead.doctor_id = v_row.doctor_id
      AND ahead.queue_date = v_row.queue_date
      AND ahead.status = 'waiting'
      AND (
        (ahead.priority = 'urgent' AND v_row.priority = 'normal')
        OR (
          ahead.priority = v_row.priority
          AND (
            ahead.checked_in_at < v_row.checked_in_at
            OR (
              ahead.checked_in_at = v_row.checked_in_at
              AND ahead.ticket_number < v_row.ticket_number
            )
          )
        )
      );

    v_estimated_wait := v_people_ahead * GREATEST(10, COALESCE(v_row.slot_duration_minutes, 15));
  END IF;

  SELECT b.board_token
  INTO v_board_token
  FROM public.clinic_queue_boards b
  WHERE b.clinic_id = v_row.clinic_id
    AND b.is_active = true
  LIMIT 1;

  RETURN jsonb_build_object(
    'clinic_name', v_row.clinic_name,
    'ticket_code', v_row.ticket_code,
    'status', v_row.status,
    'priority', v_row.priority,
    'doctor_name', v_row.doctor_name,
    'room_label', v_row.room_label,
    'people_ahead', v_people_ahead,
    'estimated_wait_minutes', v_estimated_wait,
    'called_at', v_row.called_at,
    'queue_date', v_row.queue_date::text,
    'refresh_channel_token', v_board_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_queue_board(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_queue_board(uuid) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.get_public_ticket_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_ticket_status(uuid) TO anon, authenticated;
