ALTER TABLE public.execution_failures
  ADD COLUMN queue_job_id text,
  ADD COLUMN failure_category text,
  ADD COLUMN queue_state text,
  ADD COLUMN queue_attempts_made integer CHECK (queue_attempts_made >= 0),
  ADD COLUMN queue_attempts_started integer CHECK (queue_attempts_started >= 0),
  ADD COLUMN queue_finished_at timestamptz,
  ADD COLUMN unresolved_external_action boolean NOT NULL DEFAULT false;

ALTER TABLE public.execution_outbox ADD COLUMN cancelled_at timestamptz;

CREATE INDEX executions_managed_reconcile_idx ON public.executions (id)
  WHERE execution_version = 1;

CREATE INDEX execution_failures_unreceived_idx ON public.execution_failures (execution_id)
  WHERE received_at IS NULL;
