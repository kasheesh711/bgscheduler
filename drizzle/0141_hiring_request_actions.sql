-- Both the private inbox and the website change resolved_at. Keep the history on reopen.
CREATE FUNCTION hiring_log_request_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.processing_history := jsonb_build_array(jsonb_build_object(
    'at', clock_timestamp(), 'actor', 'Hiring inbox',
    'outcome', CASE WHEN NEW.resolved_at IS NULL THEN 'Reopened the request.' ELSE 'Resolved the request.' END
  )) || NEW.processing_history;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER hiring_request_state BEFORE UPDATE OF resolved_at ON hiring_requests
FOR EACH ROW WHEN ((OLD.resolved_at IS NULL) <> (NEW.resolved_at IS NULL))
EXECUTE FUNCTION hiring_log_request_state();
--> statement-breakpoint
-- Writes from the delivery worker and staff tools share the same private history.
CREATE FUNCTION hiring_log_request_action() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target text;
  action_at timestamptz := NEW.created_at;
  handler text := 'Hiring email';
  outcome text;
  event_key text := TG_TABLE_NAME || ':' || NEW.id;
  topics text[] := ARRAY['Reschedule','Booking problem','Mock teaching times'];
BEGIN
  IF TG_TABLE_NAME = 'hiring_audit' THEN
    handler := NEW.actor;
    target := NEW.detail->>'requestId';
    outcome := CASE NEW.action
      WHEN 'cancel_visit' THEN 'Cancelled the visit.'
      WHEN 'cancel_funnel_visit' THEN 'Cancelled the appointment.'
      WHEN 'send_new_link' THEN 'Queued a new booking link.'
      WHEN 'visit-move-staff' THEN 'Moved the visit.'
      WHEN 'visit-move' THEN 'Moved the visit.'
      WHEN 'visit-booking' THEN 'Booked the visit.'
      WHEN 'booking' THEN 'Booked the appointment.'
      WHEN 'manual-mock-booked' THEN 'Booked mock teaching.'
      WHEN 'reschedule_mock' THEN 'Moved mock teaching.'
      WHEN 'call-moved' THEN 'Moved the pre-screen call.'
    END;
    IF NEW.action IN ('cancel_visit','cancel_funnel_visit','send_new_link') THEN
      topics := array_append(topics, 'Cancel a booking');
    END IF;
    IF NEW.action = 'call-moved' THEN topics := array_remove(topics, 'Mock teaching times'); END IF;
  ELSE
    action_at := NEW.sent_at;
    IF TG_TABLE_NAME = 'hiring_outbox' THEN
      IF NOT EXISTS (SELECT 1 FROM public.hiring_candidates c WHERE c.id = NEW.candidate_id
          AND lower(c.email) = lower(NEW.payload->>'to')) THEN RETURN NULL; END IF;
      IF NEW.key LIKE NEW.candidate_id::text || ':request-reply:%' THEN
        target := split_part(NEW.key, ':', 3);
        outcome := 'Sent a reply by email. ' || coalesce(NEW.payload->>'subject','');
      ELSIF NEW.key ~ ('^' || NEW.candidate_id || ':(visit|mock)-invite:[0-9]+$') THEN
        outcome := 'Sent a new booking link by email.';
        topics := array_append(topics, 'Cancel a booking');
      ELSIF NEW.key LIKE NEW.candidate_id::text || ':visit-cancelled:%' THEN
        outcome := 'Sent the visit cancellation by email.';
        topics := array_append(topics, 'Cancel a booking');
      ELSIF NEW.key = 'booking:' || NEW.booking_id || ':email' AND EXISTS (
        SELECT 1 FROM public.hiring_bookings b WHERE b.id = NEW.booking_id AND b.candidate_id = NEW.candidate_id
          AND b.kind IN ('paper','mock')
      ) THEN
        outcome := 'Sent the appointment details by email. ' || coalesce(NEW.payload->>'subject','');
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.hiring_staff_candidates c WHERE c.id = NEW.candidate_id
          AND lower(c.email) = lower(NEW.to_email)) THEN RETURN NULL; END IF;
      outcome := CASE NEW.kind
        WHEN 'cancelled' THEN 'Sent the interview cancellation by email.'
        WHEN 'moved' THEN 'Sent the new interview time by email.'
        WHEN 'confirmed' THEN 'Sent the interview confirmation by email.'
        WHEN 'invite' THEN 'Sent an interview link by email.'
      END;
      IF NEW.kind IN ('cancelled','invite') THEN topics := array_append(topics, 'Cancel a booking'); END IF;
    END IF;
  END IF;
  IF outcome IS NULL THEN RETURN NULL; END IF;

  -- A direct reply may arrive after closure. Otherwise require exactly one
  -- compatible request that was open when the action started.
  WITH matches AS (
    SELECT id FROM public.hiring_requests
    WHERE (CASE WHEN TG_TABLE_NAME = 'hiring_staff_messages' THEN staff_candidate_id ELSE candidate_id END) = NEW.candidate_id
      AND created_at <= NEW.created_at
      AND CASE WHEN target IS NOT NULL THEN id::text = target
        ELSE topic = ANY(topics) AND (resolved_at IS NULL OR resolved_at >= NEW.created_at) END
  )
  UPDATE public.hiring_requests SET processing_history = jsonb_build_array(jsonb_build_object(
    'at', action_at, 'actor', handler, 'outcome', outcome, 'event', event_key
  )) || processing_history
  WHERE id = (SELECT (array_agg(id))[1] FROM matches HAVING count(*) = 1)
    AND NOT processing_history @> jsonb_build_array(jsonb_build_object('event',event_key));
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER hiring_request_audit AFTER INSERT ON hiring_audit
FOR EACH ROW WHEN (NEW.candidate_id IS NOT NULL AND NEW.action IN
  ('cancel_visit','cancel_funnel_visit','send_new_link','visit-move-staff','visit-move',
   'visit-booking','booking','manual-mock-booked','reschedule_mock','call-moved'))
EXECUTE FUNCTION hiring_log_request_action();
--> statement-breakpoint
CREATE TRIGGER hiring_request_email AFTER INSERT OR UPDATE OF status ON hiring_outbox
FOR EACH ROW WHEN (NEW.kind = 'email' AND NEW.status = 'sent' AND NEW.sent_at IS NOT NULL
  AND nullif(NEW.receipt->>'id','') IS NOT NULL)
EXECUTE FUNCTION hiring_log_request_action();
--> statement-breakpoint
CREATE TRIGGER hiring_request_staff_email AFTER INSERT OR UPDATE OF status ON hiring_staff_messages
FOR EACH ROW WHEN (NEW.status = 'sent' AND NEW.sent_at IS NOT NULL AND NEW.kind <> 'attendance')
EXECUTE FUNCTION hiring_log_request_action();
