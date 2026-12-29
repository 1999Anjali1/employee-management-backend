ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS manager_id integer REFERENCES employees (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- Existing accounts become plain employees. Promote the first admin with: npm run make-admin
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'employee' CHECK (role IN ('admin', 'manager', 'employee')),
  ADD COLUMN IF NOT EXISTS employee_id integer UNIQUE REFERENCES employees (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

-- Old reset tokens were stored as plain text. Version 2 stores only a hash, so clear them.
UPDATE users SET reset_token = NULL, reset_token_expiry = NULL;

CREATE INDEX IF NOT EXISTS employees_manager_idx ON employees (manager_id);
CREATE INDEX IF NOT EXISTS employees_department_idx ON employees (department);

CREATE TABLE leave_types (
  code text PRIMARY KEY,
  name text NOT NULL,
  days_per_year integer, -- NULL means no yearly limit
  sort integer NOT NULL
);
INSERT INTO leave_types VALUES
  ('annual', 'Annual leave', 21, 1),
  ('sick', 'Sick leave', 14, 2),
  ('emergency', 'Emergency leave', 5, 3),
  ('unpaid', 'Unpaid leave', NULL, 4);

CREATE TABLE leave_requests (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  type text NOT NULL REFERENCES leave_types (code),
  start_date date NOT NULL,
  end_date date NOT NULL,
  days integer NOT NULL CHECK (days > 0),
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by integer REFERENCES users (id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX leave_requests_employee_idx ON leave_requests (employee_id, start_date);
CREATE INDEX leave_requests_status_idx ON leave_requests (status);

-- Only the last four characters are kept: enough to recognise a document, useless if leaked.
CREATE TABLE documents (
  id serial PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('qid', 'passport', 'visa', 'health_card', 'contract')),
  last_four text,
  expiry_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, type)
);
CREATE INDEX documents_expiry_idx ON documents (expiry_date);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  actor_id integer REFERENCES users (id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id integer,
  summary text NOT NULL,
  changes jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity, entity_id);
