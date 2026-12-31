ALTER TABLE records
  ADD COLUMN provider varchar(120),
  ADD COLUMN issue_date date,
  -- One of the record's recipients. The API keeps the two in step.
  ADD COLUMN responsible_email varchar(254),
  -- In rupees.
  ADD COLUMN renewal_cost numeric(12, 2),
  ADD COLUMN auto_renew boolean NOT NULL DEFAULT false,
  ADD COLUMN renewal_url varchar(2000),
  ADD CONSTRAINT records_issue_not_after_expiry CHECK (issue_date <= expiry_date),
  ADD CONSTRAINT records_responsible_email_lower CHECK (responsible_email = lower(responsible_email)),
  ADD CONSTRAINT records_renewal_cost_not_negative CHECK (renewal_cost >= 0),
  ADD CONSTRAINT records_renewal_url_http CHECK (renewal_url ~* '^https?://');

-- Only filled in by "Mark as renewed".
ALTER TABLE expiry_history
  ADD COLUMN amount_paid numeric(12, 2) CHECK (amount_paid >= 0),
  ADD COLUMN invoice_number varchar(100);
