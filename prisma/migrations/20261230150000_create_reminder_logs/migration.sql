-- One row per person, service and day, so that a retry or restart can't send the same reminder twice.
CREATE TABLE reminder_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL REFERENCES records (id) ON DELETE CASCADE,
  recipient_email varchar(254) NOT NULL,
  reminder_date date NOT NULL,
  expiry_date date NOT NULL,
  status varchar(20) NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
  attempts smallint NOT NULL DEFAULT 1,
  error text,
  sent_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX reminder_logs_record_id_recipient_email_reminder_date_key
  ON reminder_logs (record_id, recipient_email, reminder_date);
