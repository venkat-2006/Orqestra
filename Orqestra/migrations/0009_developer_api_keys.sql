CREATE TABLE public.developer_api_keys (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  workflow_id integer NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 3 AND
    scopes <@ ARRAY['workflow:read', 'execution:trigger', 'execution:read']::text[]),
  key_digest bytea NOT NULL CHECK (octet_length(key_digest) = 32),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz
);

CREATE INDEX developer_api_keys_owner_created ON public.developer_api_keys (user_id, created_at DESC);
