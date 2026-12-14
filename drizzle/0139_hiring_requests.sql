CREATE TABLE hiring_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid REFERENCES hiring_candidates(id),
  staff_candidate_id uuid REFERENCES hiring_staff_candidates(id),
  topic text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  alert_status text NOT NULL DEFAULT 'pending',
  alert_attempt_at timestamptz,
  CHECK (num_nonnulls(candidate_id, staff_candidate_id) = 1)
);
--> statement-breakpoint
CREATE INDEX hiring_requests_open ON hiring_requests(candidate_id) WHERE resolved_at IS NULL;
--> statement-breakpoint
ALTER TABLE hiring_staff_candidates ADD COLUMN attendance_confirmed_at timestamptz;
--> statement-breakpoint
ALTER TABLE hiring_staff_messages DROP CONSTRAINT hiring_staff_message_kind,
  ADD CONSTRAINT hiring_staff_message_kind CHECK (kind IN ('invite','confirmed','moved','cancelled','attendance'));
