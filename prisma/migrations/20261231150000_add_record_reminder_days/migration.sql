-- Each record has its own reminder days. The project's own days are only what a new record starts with.
CREATE TABLE record_reminder_days (
  record_id uuid NOT NULL REFERENCES records (id) ON DELETE CASCADE,
  days_before smallint NOT NULL CHECK (days_before > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (record_id, days_before)
);

-- Records that already exist keep the reminders they have been getting from their project.
INSERT INTO record_reminder_days (record_id, days_before)
SELECT r.id, d.days_before FROM records r JOIN reminder_days d ON d.project_id = r.project_id WHERE d.is_active;
