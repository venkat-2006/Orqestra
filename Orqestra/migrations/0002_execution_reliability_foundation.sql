-- Nullable execution and checkpoint fields keep historical rows outside managed dispatch.
ALTER TABLE public.executions
  ADD COLUMN execution_version smallint,
  ADD COLUMN queue_job_id text,
  ADD COLUMN workflow_snapshot jsonb,
  ADD COLUMN scheduled_for timestamp,
  ADD COLUMN claim_token uuid,
  ADD COLUMN claim_expires_at timestamptz,
  ADD COLUMN attempts_started integer CHECK (attempts_started >= 0),
  ADD COLUMN failure_code text;

CREATE UNIQUE INDEX executions_queue_job_id_key
  ON public.executions (queue_job_id) WHERE queue_job_id IS NOT NULL;

CREATE UNIQUE INDEX executions_cron_occurrence_key
  ON public.executions (workflow_id, scheduled_for) WHERE scheduled_for IS NOT NULL;

ALTER TABLE public.execution_steps
  ADD COLUMN checkpoint_key text,
  ADD COLUMN action_started_at timestamptz;

CREATE UNIQUE INDEX execution_steps_checkpoint_key
  ON public.execution_steps (execution_id, checkpoint_key) WHERE checkpoint_key IS NOT NULL;

-- The outbox and failure ledger retain their execution references if the legacy
-- workflow deletion path cascades through the execution table.
CREATE TABLE public.execution_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  execution_id integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('execution.enqueue', 'dlq.publish')),
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  published_at timestamptz,
  UNIQUE (execution_id, kind)
);

CREATE INDEX execution_outbox_ready_idx
  ON public.execution_outbox (available_at, id) WHERE published_at IS NULL;

CREATE TABLE public.execution_failures (
  execution_id integer PRIMARY KEY,
  workflow_id integer NOT NULL,
  user_id integer NOT NULL,
  failure_code text NOT NULL,
  summary text NOT NULL CHECK (char_length(summary) <= 1024),
  attempts_started integer NOT NULL CHECK (attempts_started >= 0),
  requires_review boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz
);
