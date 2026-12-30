CREATE TABLE public.workflow_credentials (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  origin text NOT NULL,
  ciphertext bytea NOT NULL CHECK (octet_length(ciphertext) >= 30),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  revoked_at timestamptz
);

CREATE INDEX workflow_credentials_owner_created ON public.workflow_credentials (user_id, created_at DESC);
