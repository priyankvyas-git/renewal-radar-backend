ALTER TABLE projects ADD COLUMN remind_after_expiry boolean NOT NULL DEFAULT false;

-- An extra reminder, sent once on this date. Cleared after it is sent.
ALTER TABLE records
  ADD COLUMN one_time_reminder_date date,
  ADD COLUMN last_manual_reminder_at timestamptz,
  ADD CONSTRAINT records_one_time_reminder_before_expiry CHECK (one_time_reminder_date < expiry_date);

CREATE TABLE reminder_days (
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  days_before smallint NOT NULL CHECK (days_before > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, days_before)
);

-- Projects that already exist get the same defaults as new ones.
INSERT INTO reminder_days (project_id, days_before)
SELECT id, days FROM projects CROSS JOIN (VALUES (15), (7), (1)) AS defaults (days);

CREATE TABLE record_recipients (
  record_id uuid NOT NULL REFERENCES records (id) ON DELETE CASCADE,
  email varchar(254) NOT NULL CHECK (email = lower(email)),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (record_id, email)
);
