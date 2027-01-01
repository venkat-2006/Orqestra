# Orqestra community support

Venkat maintains Orqestra. Community support is best effort. There are no service-level, uptime, response-time or commercial support commitments.

- **Bugs.** Open a [GitHub issue](https://github.com/venkat-2006/Orqestra/issues/new/choose) using the bug report template. Include the version, platform, expected behavior, actual behavior and a minimal reproduction with synthetic data. Share redacted error summaries.
- **Feature requests.** Use the feature request template. Describe the workflow, current limitation, desired outcome and how you would verify it.
- **Security.** Follow the [private vulnerability reporting policy](SECURITY.md#reporting-a-vulnerability). Keep credentials, private workflow data and vulnerability details out of public issues.

The supported scope is private self-hosted orchestration on the documented Windows and Linux paths, including password authentication, workflow-as-code, durable DAG execution, recovery, the dashboard, CLI, SDK and scoped keys. Private cron, signed webhooks, origin-bound HTTP and alerts are optional operator-managed features.

Trusted custom actions and closed staging are experimental. OAuth, GitHub events, Slack and Discord delivery and authenticated upstream REST have fixture coverage. Real OAuth and external provider delivery remain unverified. The public playground and documentation are free. Managed cloud execution is unavailable. Stable v1.0.0 publication remains pending.
