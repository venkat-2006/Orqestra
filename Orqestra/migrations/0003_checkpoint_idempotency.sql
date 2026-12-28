-- Historical and non-idempotent actions retain NULL in both columns.
ALTER TABLE public.execution_steps
  ADD COLUMN action_idempotency_key uuid,
  ADD COLUMN action_replay_until timestamptz,
  ADD CONSTRAINT execution_steps_replay_evidence_check
    CHECK ((action_idempotency_key IS NULL) = (action_replay_until IS NULL));
