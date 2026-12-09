\set ON_ERROR_STOP on
CREATE SCHEMA IF NOT EXISTS film_local_control;
CREATE TABLE IF NOT EXISTS film_local_control.disposable (
  name text PRIMARY KEY CHECK (name = 'filmassets1b_database')
);
INSERT INTO film_local_control.disposable VALUES ('filmassets1b_database') ON CONFLICT DO NOTHING;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'film_runtime') THEN
    CREATE ROLE film_runtime LOGIN PASSWORD 'film_runtime';
  END IF;
END;
$$;
GRANT CONNECT ON DATABASE film_local TO film_runtime;
GRANT USAGE ON SCHEMA public TO film_runtime;
