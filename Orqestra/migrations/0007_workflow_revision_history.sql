CREATE TABLE public.workflow_revisions (
  workflow_id integer NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  number integer NOT NULL CHECK (number > 0),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source text NOT NULL CHECK (source IN ('baseline', 'created', 'edited', 'restored')),
  restored_from integer CHECK (restored_from > 0 AND restored_from < number),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  PRIMARY KEY (workflow_id, number),
  CHECK ((source = 'restored') = (restored_from IS NOT NULL))
);

-- Record precisely the definition available at migration time.
INSERT INTO public.workflow_revisions (workflow_id, number, source, definition)
SELECT id, 1, 'baseline', jsonb_build_object(
  'name', name, 'trigger_type', trigger_type, 'cron_expression', cron_expression,
  'schedule_enabled', CASE WHEN trigger_type = 'cron' THEN next_run_at IS NOT NULL END,
  'config', config
)
FROM public.workflows;

ALTER TABLE public.executions ADD COLUMN workflow_revision_number integer CHECK (workflow_revision_number > 0);
