CREATE TABLE public.workflow_webhooks (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  workflow_id integer NOT NULL,
  secret_ciphertext bytea NOT NULL CHECK (octet_length(secret_ciphertext) >= 30),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  rotated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  revoked_at timestamptz,
  UNIQUE (user_id, workflow_id)
);

ALTER TABLE public.executions
  ADD COLUMN trigger_source text CHECK (trigger_source = 'webhook');
