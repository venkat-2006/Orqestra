export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Id = number | string;
export type RunInput = string | number | boolean;
export interface RequestOptions { signal?: AbortSignal }
export type ExecutionStatus = 'pending' | 'queued' | 'running' | 'success' | 'failed';
export interface WorkflowStep {
  id: string;
  type: string;
  depends_on?: string[];
  condition?: { field?: string; operator: 'equals' | 'not-equals' | 'greater-than' | 'less-than' | 'is-true' | 'is-false' | 'is-null' | 'exists' | 'contains'; value?: RunInput | null };
  when?: { branch: string; path: 'then' | 'else' };
  join?: 'any-selected';
  credential?: { id: string; version: number };
  [property: string]: Json | undefined;
}
export interface WorkflowDefinition {
  name: string;
  trigger_type: 'manual' | 'cron' | 'webhook';
  cron_expression?: string | null;
  schedule_enabled?: boolean;
  config: { steps: WorkflowStep[]; [property: string]: unknown };
}
export interface SavedWorkflow extends WorkflowDefinition {
  id: number;
  user_id: number;
  revision: string;
  revision_number: number | null;
  next_run_at: string | null;
}
export interface RunReceipt {
  message: string;
  execution_id: number;
  status: 'pending';
}
export interface ExecutionDetails {
  execution: {
    id: number;
    workflow_id: number;
    workflow_revision_number: number | null;
    status: ExecutionStatus;
    trigger_type: 'manual' | 'cron' | 'webhook' | null;
  };
  steps: { step_id: string; step_type: string; status: string; output: Json; retry_count: number | null }[];
  snapshot: { id: string; type: string; depends_on: string[]; when?: { branch: string; path: 'then' | 'else' } }[] | null;
}
export class OrqestraApiError extends Error {
  constructor(status: number, retryAfter?: string | null);
  readonly status: number;
  readonly retryAfterSeconds: number | null;
}
export class OrqestraClient {
  constructor(options: { origin: string; timeoutMs?: number } & ({ token?: string; apiKey?: never } | { apiKey: string; token?: never }));
  health(options?: RequestOptions): Promise<{ status: 'healthy'; rate_limit_redis: 'available' | 'unavailable' }>;
  getWorkflow(id: Id, options?: RequestOptions): Promise<SavedWorkflow>;
  importWorkflow(document: { format: 'json' | 'yaml'; document: string }, options?: RequestOptions): Promise<SavedWorkflow>;
  replaceWorkflow(id: Id, definition: WorkflowDefinition, options: RequestOptions & { revision: string }): Promise<SavedWorkflow>;
  triggerWorkflow(id: Id, options: RequestOptions & { idempotencyKey: string; inputs?: Record<string, RunInput> }): Promise<RunReceipt>;
  getExecution(id: Id, options?: RequestOptions): Promise<ExecutionDetails>;
  waitForExecution(id: Id, options?: RequestOptions & { intervalMs?: number; deadlineMs?: number }): Promise<ExecutionDetails>;
}
