-- PostgreSQL 16 baseline captured from the recovered public schema.
-- Existing tables must match the required columns and constraints below.
CREATE TABLE IF NOT EXISTS public.users (
  id serial PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamp DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.workflows (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  trigger_type text NOT NULL,
  config jsonb NOT NULL,
  created_at timestamp DEFAULT CURRENT_TIMESTAMP,
  cron_expression text,
  next_run_at timestamp,
  last_run_at timestamp
);

CREATE TABLE IF NOT EXISTS public.executions (
  id serial PRIMARY KEY,
  workflow_id integer NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL,
  started_at timestamp DEFAULT CURRENT_TIMESTAMP,
  finished_at timestamp,
  duration_ms bigint,
  moved_to_dlq boolean DEFAULT false,
  final_failure_reason text
);

CREATE TABLE IF NOT EXISTS public.execution_steps (
  id serial PRIMARY KEY,
  execution_id integer NOT NULL REFERENCES public.executions(id) ON DELETE CASCADE,
  step_id text NOT NULL,
  step_type text NOT NULL,
  status text NOT NULL,
  output jsonb,
  created_at timestamp DEFAULT CURRENT_TIMESTAMP,
  started_at timestamp,
  finished_at timestamp,
  error_message text,
  retry_count integer DEFAULT 0
);

DO $baseline$
DECLARE
  mismatch text;
BEGIN
  SELECT expected.table_name || '.' || expected.column_name
  INTO mismatch
  FROM (VALUES
    ('users', 'id', 'integer', 'NO', 'nextval(''users_id_seq''::regclass)'),
    ('users', 'email', 'text', 'NO', NULL),
    ('users', 'password_hash', 'text', 'NO', NULL),
    ('users', 'created_at', 'timestamp without time zone', 'YES', 'CURRENT_TIMESTAMP'),
    ('workflows', 'id', 'integer', 'NO', 'nextval(''workflows_id_seq''::regclass)'),
    ('workflows', 'user_id', 'integer', 'NO', NULL),
    ('workflows', 'name', 'text', 'NO', NULL),
    ('workflows', 'trigger_type', 'text', 'NO', NULL),
    ('workflows', 'config', 'jsonb', 'NO', NULL),
    ('workflows', 'created_at', 'timestamp without time zone', 'YES', 'CURRENT_TIMESTAMP'),
    ('workflows', 'cron_expression', 'text', 'YES', NULL),
    ('workflows', 'next_run_at', 'timestamp without time zone', 'YES', NULL),
    ('workflows', 'last_run_at', 'timestamp without time zone', 'YES', NULL),
    ('executions', 'id', 'integer', 'NO', 'nextval(''executions_id_seq''::regclass)'),
    ('executions', 'workflow_id', 'integer', 'NO', NULL),
    ('executions', 'user_id', 'integer', 'NO', NULL),
    ('executions', 'status', 'text', 'NO', NULL),
    ('executions', 'started_at', 'timestamp without time zone', 'YES', 'CURRENT_TIMESTAMP'),
    ('executions', 'finished_at', 'timestamp without time zone', 'YES', NULL),
    ('executions', 'duration_ms', 'bigint', 'YES', NULL),
    ('executions', 'moved_to_dlq', 'boolean', 'YES', 'false'),
    ('executions', 'final_failure_reason', 'text', 'YES', NULL),
    ('execution_steps', 'id', 'integer', 'NO', 'nextval(''execution_steps_id_seq''::regclass)'),
    ('execution_steps', 'execution_id', 'integer', 'NO', NULL),
    ('execution_steps', 'step_id', 'text', 'NO', NULL),
    ('execution_steps', 'step_type', 'text', 'NO', NULL),
    ('execution_steps', 'status', 'text', 'NO', NULL),
    ('execution_steps', 'output', 'jsonb', 'YES', NULL),
    ('execution_steps', 'created_at', 'timestamp without time zone', 'YES', 'CURRENT_TIMESTAMP'),
    ('execution_steps', 'started_at', 'timestamp without time zone', 'YES', NULL),
    ('execution_steps', 'finished_at', 'timestamp without time zone', 'YES', NULL),
    ('execution_steps', 'error_message', 'text', 'YES', NULL),
    ('execution_steps', 'retry_count', 'integer', 'YES', '0')
  ) AS expected(table_name, column_name, data_type, is_nullable, column_default)
  LEFT JOIN information_schema.columns actual
    ON actual.table_schema = 'public'
    AND actual.table_name = expected.table_name
    AND actual.column_name = expected.column_name
  WHERE (actual.data_type, actual.is_nullable, actual.column_default)
    IS DISTINCT FROM (expected.data_type, expected.is_nullable, expected.column_default)
  LIMIT 1;

  IF mismatch IS NOT NULL THEN
    RAISE EXCEPTION 'Baseline column mismatch: %', mismatch;
  END IF;

  SELECT expected.table_name || ' ' || expected.definition
  INTO mismatch
  FROM (VALUES
    ('users', 'PRIMARY KEY (id)'),
    ('users', 'UNIQUE (email)'),
    ('workflows', 'PRIMARY KEY (id)'),
    ('workflows', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
    ('executions', 'PRIMARY KEY (id)'),
    ('executions', 'FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE'),
    ('executions', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
    ('execution_steps', 'PRIMARY KEY (id)'),
    ('execution_steps', 'FOREIGN KEY (execution_id) REFERENCES executions(id) ON DELETE CASCADE')
  ) AS expected(table_name, definition)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint actual
    WHERE actual.conrelid = to_regclass('public.' || expected.table_name)
      AND actual.convalidated
      AND pg_get_constraintdef(actual.oid) = expected.definition
  )
  LIMIT 1;

  IF mismatch IS NOT NULL THEN
    RAISE EXCEPTION 'Baseline constraint mismatch: %', mismatch;
  END IF;
END
$baseline$;
