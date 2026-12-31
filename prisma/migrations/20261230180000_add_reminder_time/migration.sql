-- When a project's reminders are sent, in India time. The expiry-day reminder is always sent at 00:00 instead.
-- 23:00 is the latest, so that a failed email can still be retried on the same day.
ALTER TABLE projects
  ADD COLUMN reminder_time time(0) NOT NULL DEFAULT '10:00',
  ADD CONSTRAINT projects_reminder_time_latest CHECK (reminder_time <= '23:00');
