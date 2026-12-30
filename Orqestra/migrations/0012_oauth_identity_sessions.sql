CREATE TABLE public.oauth_identities (
  provider text NOT NULL CHECK (provider IN ('github', 'google')),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (provider, subject),
  UNIQUE (user_id, provider)
);

CREATE TABLE public.browser_sessions (
  token_digest bytea PRIMARY KEY CHECK (octet_length(token_digest) = 32),
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE INDEX browser_sessions_user ON public.browser_sessions (user_id, created_at DESC);
CREATE INDEX browser_sessions_expiry ON public.browser_sessions (expires_at);
