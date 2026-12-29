-- The tables version 1 already had. IF NOT EXISTS lets an existing database upgrade in place.
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  password text NOT NULL,
  reset_token text,
  reset_token_expiry timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS employees (
  id serial PRIMARY KEY,
  first_name text NOT NULL,
  last_name text NOT NULL,
  email text NOT NULL UNIQUE,
  phone text,
  department text,
  position text,
  salary numeric(12, 2),
  hire_date date,
  created_at timestamptz NOT NULL DEFAULT now()
);
