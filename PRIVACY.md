# Data handling in Orqestra

Orqestra Self-hosted stores workflow and execution data on infrastructure the operator controls. The public website is a static deployment on Vercel with a GitHub Pages fallback. The playground runs simulations in the browser. Its scenarios use synthetic data. The public API reference is read-only and has no configured API server. The site does not include Orqestra analytics or a tracking SDK. Hosting providers can still process request metadata under their own policies. [Vercel privacy policy](https://vercel.com/legal/privacy-policy) · [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)

## Data in a self-hosted installation

| Data | Storage and lifecycle |
| --- | --- |
| Accounts and authentication | PostgreSQL stores account emails and password hashes. Password sessions use expiring JWTs. Optional OAuth stores linked provider identifiers and hashed, revocable browser session tokens. Cookie settings depend on the deployment origin. |
| Workflows and execution evidence | PostgreSQL stores definitions, revisions, execution snapshots, accepted inputs, checkpoint outputs, failure evidence and API idempotency receipts. Input and output records can contain application data. Redis holds queue jobs and delivery evidence. |
| Developer keys and credentials | Developer keys are returned at creation. PostgreSQL stores authentication digests and key metadata. The vault encrypts credential and webhook secrets. Revocation prevents subsequent use and preserves the corresponding database record. |
| Webhooks and alerts | Optional webhook diagnostics record bounded delivery evidence. Alert settings and delivery state are stored in PostgreSQL. Enabled alerts and actions send applicable data to destinations configured by the operator. |
| Logs and metrics | Production logs apply redaction rules. Step outputs and diagnostics may still carry information from workflow authors. Protect protected operator endpoints and keep raw logs inside the operator's trust boundary. |

Workflow exports contain the workflow definition and can include user-supplied configuration and secret references. Inspect exports and checkpoint output before sharing them. Diagnostic summaries project a limited set of identifiers and status fields. Review even those summaries and screenshots before disclosure.

Deleting an eligible workflow removes dependent records governed by the database relationships. Accepted idempotency receipts survive workflow deletion and Redis retains delivery evidence. Revoking a key or credential does not remove historical backups. Webhook diagnostic visibility, alert records and browser session cleanup have specific bounds. General execution and receipt retention and backup lifetimes are operator decisions. [Production runbook](PRODUCTION.md) · [Security policy](SECURITY.md)

Operators are responsible for access, private network and TLS configuration, host protection, permitted outgoing destinations, data retention, and protected backups. Keep vault keys and runtime secrets outside Git and separate from database backups. Exercise recovery in isolation and choose retention and deletion procedures appropriate for your deployment.
