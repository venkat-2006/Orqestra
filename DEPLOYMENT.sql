-- Apply only to a new dedicated Orqestra database as its migration owner,
-- after creating the orqestra_runtime login and applying all migrations.
-- The runtime must not be a member of the owner role.
BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO orqestra_runtime;
GRANT SELECT, INSERT ON public.users TO orqestra_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflows TO orqestra_runtime;
GRANT SELECT, INSERT, UPDATE ON public.executions, public.execution_steps,
  public.execution_outbox, public.execution_failures TO orqestra_runtime;
GRANT SELECT, INSERT ON public.api_idempotency TO orqestra_runtime;
GRANT SELECT, INSERT ON public.workflow_revisions TO orqestra_runtime;
GRANT SELECT, INSERT, UPDATE ON public.execution_daily_quota TO orqestra_runtime;
GRANT SELECT, INSERT, UPDATE ON public.developer_api_keys, public.workflow_webhooks, public.workflow_credentials TO orqestra_runtime;
GRANT SELECT, INSERT, DELETE ON public.oauth_identities TO orqestra_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.browser_sessions TO orqestra_runtime;
GRANT SELECT, INSERT, UPDATE ON public.webhook_diagnostics TO orqestra_runtime;
GRANT SELECT, INSERT, UPDATE ON public.execution_alert_preferences TO orqestra_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.execution_alert_deliveries TO orqestra_runtime;
GRANT SELECT ON public.orqestra_schema_migrations TO orqestra_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO orqestra_runtime;
COMMIT;
