# Developer starters

Use a private Orqestra install and synthetic records. Set ORQESTRA_API_URL, ORQESTRA_WORKFLOW_ID and a scoped ORQESTRA_API_KEY in the starter's private environment. Grant execution:trigger and, where needed, execution:read. Store one-time keys outside source. Keep the application event ID and input values stable through delivery retries.

| Starter | Source and workflow | Expected result and recovery |
| --- | --- | --- |
| Express order intake | order-service.cjs with ../order-workflow.yaml or ../order-routing.yaml | One execution per synthetic order event. Retry an ambiguous response using the same event. Changed inputs for that event return 409. |
| GitHub issue triage | ../github-issues.cjs and ../github-issue-checkpoint.yaml | Verifies signatures and repository scope, then checkpoints the issue number and action. A duplicate signed body gets the same receipt. |
| API health monitor | run-health.yaml and wait-for-run.cjs | A successful allowlisted HTTPS GET enables a dependent checkpoint. Configure workspace alerts separately for failed runs. |
| Scheduled reporting | ../paused-schedule.yaml | Two checks complete before their outputs are collected. Review the time zone and next occurrence before enabling the schedule. |
| Background processing | wait-for-run.cjs and ../log-workflow.yaml | Accepts an event and waits for terminal state within a deadline. Resume polling by execution ID or retry the original event on a lost trigger response. |

## Run the examples

For Express, import the order YAML and issue a scoped key. Set a private STARTER_INGRESS_TOKEN of at least 32 URL-safe characters, run `npm ci --omit=dev` in this directory and start `node order-service.cjs`. Send an authenticated JSON POST to `http://127.0.0.1:3100/events/paid` with the starter ingress token. Example body `{"event_id":"fixture-paid-1","order_id":"example-12","total_cents":2500}`. The 202 response contains the execution ID. No payments occur. Protect real event intake with your application authentication and durable outbox.

For GitHub, set GITHUB_REPOSITORY_ID and GITHUB_SIGNING_SECRET privately, then run `node github-service.cjs` with the issue workflow and its scoped key. It accepts signed raw JSON at `http://127.0.0.1:3101/github/issues`. A valid issue event gets 202, invalid signatures get 401, and unhandled repositories or events get 204. Preserve raw bytes on retry. Actual provider delivery still requires authorized HTTPS staging.

For health checks, replace the fixture URL with a safe approved endpoint and allowlist that origin. A credentialed probe needs an exact origin-bound vault credential version. Open Settings to enable alerts on an approved installation. For a log-only example, import the log workflow and run `node wait-for-run.cjs <workflow-id> <stable-event-id>`. The TypeScript example uses the same SDK. Review an uncertain external result before deciding whether to repeat an action.
