CREATE TABLE public.execution_alert_preferences (
  user_id integer PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  retry_exhaustion_only boolean NOT NULL DEFAULT false,
  configuration jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  enabled_at timestamp NOT NULL DEFAULT statement_timestamp(),
  next_send_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE public.execution_alert_deliveries (
  execution_id integer PRIMARY KEY,
  workflow_id integer NOT NULL,
  user_id integer NOT NULL,
  preference_version integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('workflow_failure','retry_exhausted')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','sent','uncertain','exhausted','cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  ready_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  finished_at timestamptz
);

CREATE INDEX execution_alert_deliveries_ready ON public.execution_alert_deliveries (ready_at, execution_id)
  WHERE state IN ('pending','sending');
CREATE INDEX execution_alert_deliveries_owner ON public.execution_alert_deliveries (user_id, execution_id DESC);
CREATE INDEX execution_alert_candidates ON public.executions (finished_at, id)
  WHERE execution_version=1 AND status='failed';
