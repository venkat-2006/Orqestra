-- Keep acceptance receipts independently of workflow and execution deletion.
CREATE TABLE public.api_idempotency (
  user_id integer NOT NULL CHECK (user_id > 0),
  operation text NOT NULL,
  key_digest bytea NOT NULL CHECK (octet_length(key_digest) = 32),
  request_fingerprint bytea NOT NULL CHECK (octet_length(request_fingerprint) = 32),
  execution_id integer NOT NULL UNIQUE CHECK (execution_id > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, operation, key_digest)
);
