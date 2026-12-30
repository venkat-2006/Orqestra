CREATE SEQUENCE public.webhook_diagnostic_index;

CREATE TABLE public.webhook_diagnostics (
  webhook_id uuid NOT NULL REFERENCES public.workflow_webhooks(id) ON DELETE CASCADE,
  slot integer NOT NULL CHECK (slot BETWEEN 0 AND 127),
  event_id bigint NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  result text NOT NULL CHECK (result IN ('accepted', 'duplicate', 'stale_signature', 'invalid_signature',
    'invalid_payload', 'delivery_conflict', 'revoked', 'throttled', 'daily_quota', 'unavailable')),
  execution_id integer,
  PRIMARY KEY (webhook_id, slot)
);
