-- Previously keyed actions did not record a contract revision. They remain ineligible for replay.
ALTER TABLE public.execution_steps
  ADD COLUMN action_contract_id text,
  ADD CONSTRAINT execution_steps_contract_requires_key
    CHECK (action_contract_id IS NULL OR action_idempotency_key IS NOT NULL);
