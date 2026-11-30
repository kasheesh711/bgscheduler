CREATE TABLE hiring_staff_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seek_job_id text NOT NULL,
  title text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  mode text NOT NULL DEFAULT 'meet',
  minutes integer NOT NULL DEFAULT 30,
  day_start_minute integer NOT NULL DEFAULT 600,
  day_end_minute integer NOT NULL DEFAULT 1020,
  calendars jsonb NOT NULL,
  guests jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hiring_staff_role_mode CHECK (mode IN ('meet','onsite')),
  CONSTRAINT hiring_staff_role_hours CHECK (minutes BETWEEN 15 AND 120 AND day_start_minute >= 0 AND day_end_minute <= 1440 AND day_start_minute + minutes <= day_end_minute)
);
--> statement-breakpoint
CREATE UNIQUE INDEX hiring_staff_roles_seek_job ON hiring_staff_roles(seek_job_id);
--> statement-breakpoint
CREATE TABLE hiring_staff_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL REFERENCES hiring_staff_roles(id),
  seek_application_id text,
  name text NOT NULL,
  email text NOT NULL,
  phone text,
  stage text NOT NULL DEFAULT 'new',
  invited_at timestamptz,
  link_expires_at timestamptz,
  interview_start timestamptz,
  interview_end timestamptz,
  moved boolean NOT NULL DEFAULT false,
  calendar_event_id text,
  meet_url text,
  calendar_error text,
  result_note text,
  revision integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hiring_staff_stage CHECK (stage IN ('new','invited','booked','passed','not_selected','no_show','cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX hiring_staff_candidates_application ON hiring_staff_candidates(seek_application_id);
--> statement-breakpoint
CREATE UNIQUE INDEX hiring_staff_candidates_role_email ON hiring_staff_candidates(role_id, email);
--> statement-breakpoint
CREATE TABLE hiring_staff_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  candidate_id uuid NOT NULL REFERENCES hiring_staff_candidates(id),
  kind text NOT NULL,
  to_email text NOT NULL,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hiring_staff_message_kind CHECK (kind IN ('invite','confirmed','moved','cancelled')),
  CONSTRAINT hiring_staff_message_status CHECK (status IN ('pending','sending','sent','failed','uncertain'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX hiring_staff_messages_key ON hiring_staff_messages(key);
--> statement-breakpoint
CREATE INDEX hiring_staff_messages_candidate ON hiring_staff_messages(candidate_id);
--> statement-breakpoint
-- Kevin, 30 Nov 2026: free times come from Kem's work calendar only; the invite goes to both of her addresses.
INSERT INTO hiring_staff_roles (seek_job_id, title, calendars, guests) VALUES
  ('96088431', 'Talent Acquisition Executive', '["kem.w@begiftededucation.com"]', '["kem.w@begiftededucation.com","k.waritpariya@gmail.com"]'),
  ('95977323', 'Strategy & Operations Excellence Executive', '["kem.w@begiftededucation.com"]', '["kem.w@begiftededucation.com","k.waritpariya@gmail.com"]'),
  ('95977289', 'People Development Specialist', '["kem.w@begiftededucation.com"]', '["kem.w@begiftededucation.com","k.waritpariya@gmail.com"]'),
  ('95580121', 'Marketing Operation & Campaign Executive', '["kem.w@begiftededucation.com"]', '["kem.w@begiftededucation.com","k.waritpariya@gmail.com"]')
ON CONFLICT (seek_job_id) DO NOTHING;
