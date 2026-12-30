-- A type without a project is built in and shared by every project.
CREATE TABLE item_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid REFERENCES projects (id) ON DELETE CASCADE,
  name varchar(80) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX item_types_built_in_name_key ON item_types (lower(name)) WHERE project_id IS NULL;
CREATE UNIQUE INDEX item_types_project_name_key ON item_types (project_id, lower(name));

INSERT INTO item_types (name) VALUES ('Domain'), ('Server'), ('SSL certificate');

-- A type in use can't be deleted on its own, but deleting a project still removes its types and records together.
CREATE TABLE records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  item_type_id uuid NOT NULL REFERENCES item_types (id),
  name varchar(200) NOT NULL,
  expiry_date date NOT NULL,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX records_project_id_expiry_date_idx ON records (project_id, expiry_date);
CREATE INDEX records_item_type_id_idx ON records (item_type_id);

CREATE TABLE expiry_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL REFERENCES records (id) ON DELETE CASCADE,
  previous_expiry_date date NOT NULL,
  new_expiry_date date NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX expiry_history_record_id_idx ON expiry_history (record_id);
