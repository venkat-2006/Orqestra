# Proposed Orqestra Self-hosted v1.0.0 launch

Status is **NO-GO for stable promotion**. The synchronized rc.13 closeout is `6f4655c`, the healthy deployed runtime is `5568c9f`, and the local archive matches its existing SHA-256 manifest. Reuse those [qualification results](QUALIFICATION.md) and the [gate matrix](STABLE_RELEASE.md). Treat version, licensing, installation and packaging changes as inputs to final candidate verification.

## Owner decisions

| Decision | Proposal | Approval needed |
| --- | --- | --- |
| Independent onboarding | Have an independent developer complete the [exercise](INDEPENDENT_ONBOARDING.md) and return the checklist for each supported native platform | Authorize private archive access, nominate testers and sign off on completion or restrict the advertised platform scope. Record failures and retest documentation corrections. |
| License | **Approved.** Apache-2.0 for Orqestra-owned software. The owner confirmed rights and contributor permissions | Verify licenses and notices in the exact stable archive. |
| Distribution | **Approved channel.** Publish the verified self-hosted archive through a single GitHub Release | Authorize publication from the exact stable commit after qualification. |
| Community support and security reporting | **Approved.** Venkat maintains the project, with GitHub Issues for ordinary reports and enabled private vulnerability reporting | Review release-facing links. [Support policy](SUPPORT.md) |
| Stable promotion | Promote the verified stable candidate once all mandatory gates pass | Explicitly approve the stable version change, guarded cutover, tag and GitHub publication. |

## Licensing and third-party obligations

The approved [Apache License 2.0](LICENSE) covers Orqestra-owned software. The application, lockfile root and private SDK now declare Apache-2.0. The original evaluation archive predates this change.

| Option | Distribution implications |
| --- | --- |
| **Apache 2.0, recommended** | Permits reuse and commercial redistribution and includes an explicit contributor patent grant. Preserve applicable notices, include the license and carry forward required attributions and modification notices. [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) |
| **MIT** | Short permissive terms fit broad reuse. Keep the copyright and permission notice with copies or substantial portions. The license text has no express patent grant. [MIT license text](https://opensource.org/license/mit) |
| **Proprietary** | Requires approved proprietary terms that expressly grant customers the intended use or redistribution rights. Keep all third-party permissions and notices. This route offers the owner more control over distribution and provides less certainty for community reuse. |

The runtime lock metadata lists MIT, ISC, BSD variants, 0BSD, Apache-2.0, BlueOak-1.0.0 and OFL-1.1. The browser audit checked actual emitted modules, CSS and fonts. The packaging and public build collect upstream licenses and notices for these assets. Review the shipped inventory again if the stable candidate changes dependencies or build inputs. [Release notices](RELEASE_NOTICES.md) · [Blue Oak terms](https://blueoakcouncil.org/license/1.0.0) · [SIL OFL guidance](https://openfontlicense.org/ofl-faq/)

## Proposed GitHub Release

Title the release **Orqestra Self-hosted v1.0.0**. Attach `orqestra-1.0.0.tgz` and `SHA256SUMS.txt`. Include the approved `LICENSE`, applicable notices, dependency inventory and installation/runbook material in the archive. Add version-pinned links in the release body for installation, known limitations, release notices and the confirmed private security contact. GitHub's generated source archives are supplemental to the verified installable artifact. [GitHub Releases guide](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)

**Draft release notes.** Orqestra Self-hosted runs durable DAGs on developer-managed infrastructure. It includes a private workspace, CLI and SDK, workflow-as-code imports and revision-aware sync, scoped API keys, checkpoint recovery, operator diagnostics and installation and recovery guides. Supported native environments are Windows x64 and Linux on the independently verified scope, using Node.js 22.13+ or 24 LTS, npm, PostgreSQL 16, authenticated Redis 7 and persistent storage. Linux Compose is optional. The free public playground and documentation remain available. Managed cloud execution is unavailable. Real OAuth and external provider delivery are unverified. Operators are responsible for access controls, storage growth, retention decisions and tested backups.

## Proposed support

Community support is best effort through GitHub Issues for bugs and documentation gaps. Include the exact version, OS, sanitized reproduction steps and expected versus actual behavior. For an actionable security report, use the approved private disclosure route and share redacted evidence. There are no guaranteed response times, uptime commitments or commercial support terms.

- **Supported** within the documented private self-hosted scope are password authentication, workflow import and revision review, DAG execution, checkpoints, CLI, SDK, scoped keys and the documented recovery paths.
- **Optional** operator-managed features include private cron, signed webhooks, origin-bound HTTP and alerts when configured as documented. Public signup and public ingress are outside the supported scope.
- **Experimental** features include trusted custom action extensions and closed staging. GitHub and Google OAuth, GitHub event ingestion, Slack, Discord and authenticated upstream REST are fixture-verified. Live provider behavior remains unverified. Managed cloud execution requires separate qualification.

## Promotion procedure after approval

1. Record independent onboarding results and owner approvals. Confirm the stable scope, security disclosure route, notices, package ownership, staging source SHA and rollback owner. Recheck clean and synchronized `main`. Keep the rc.13 archive, private runtime configuration and recovery evidence available for rollback.
2. On `main`, synchronize application and SDK versions, lockfile package roots, OpenAPI and generated documentation, installer examples, deployment tags and release notes to `1.0.0`. Preserve historical rc.13 evidence. Add the approved copyright and license texts and notices, and update packaging to include them. Review the staged diff and scan for secrets.
3. Build twice from the same exact commit and pinned toolchain using `npm ci` and `npm run release:pack` in `Orqestra/`. Compare archive SHA-256s, verify the asset inventory and confirm the approved license and notices are present. Verify a clean install of the stable archive. Commit and push as authorized. Require green exact-SHA CI, including browser, integration, package, Compose, host-loss and public-site checks. Rebuild and requalify whenever the candidate changes.
4. With separate authorization for the live restart, follow [operations](OPERATIONS.md) and the [production runbook](PRODUCTION.md). Check fresh authenticated backups, isolated restores, original record and queue evidence, and the migration ledger before cutover. Verify loopback listeners and five roles. If approved, run a private smoke and same-key replay. Hold and follow rollback procedures if health or preservation fails. Keep the recovered database and application configuration private.
5. Deploy the verified static build to the existing Vercel project. Verify canonical URL, static fingerprint, OpenAPI version, public docs and playground, private route exclusion and the Pages fallback. Keep the free deployment and the existing product availability statements.
6. With final publication approval, create the annotated `v1.0.0` tag at the verified source SHA. Verify the tag target and release assets in a GitHub draft before publishing. Download the published archive and manifest, recheck the checksum, and verify the release, install, docs and playground links. Distribution is through GitHub Releases under this proposal.

Expected final links after promotion are the [stable release](https://github.com/venkat-2006/Orqestra/releases/tag/v1.0.0), [versioned installation guide](https://github.com/venkat-2006/Orqestra/blob/v1.0.0/INSTALL.md), [public documentation](https://orqestra-engine.vercel.app/docs/) and [playground](https://orqestra-engine.vercel.app/playground/). The version-specific GitHub links are proposed until the tag exists.
