-- Each record has its own reminder time and daily reminders after expiry. The project's own are only what a new record
-- starts with. As for projects, 23:00 is the latest, so that a failed email can still be retried on the same day.
ALTER TABLE records
  ADD COLUMN remind_after_expiry boolean NOT NULL DEFAULT false,
  ADD COLUMN reminder_time time(0) NOT NULL DEFAULT '10:00',
  ADD CONSTRAINT records_reminder_time_latest CHECK (reminder_time <= '23:00');

-- Records that already exist keep the reminders they have been getting from their project.
UPDATE records r
SET remind_after_expiry = p.remind_after_expiry, reminder_time = p.reminder_time
FROM projects p WHERE p.id = r.project_id;
