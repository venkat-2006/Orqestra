# Install Orqestra 1.0.0-rc.10

Orqestra runs developer workflow DAGs from manual requests or cron schedules. It uses one API with a packaged dashboard and four background processes. Use an up-to-date Node.js 22 LTS (22.13 or newer) or 24 LTS, npm, PostgreSQL 16, and Redis 7. Docker is optional. Windows can use native PostgreSQL and Redis in WSL Ubuntu. Linux can run both native services.

## Verify and install the archive

Obtain the application tarball and SHA256SUMS.txt from the approved release candidate artifacts. Compare the expected digest from the candidate build before extracting.

~~~powershell
Get-Content SHA256SUMS.txt
Get-FileHash -Algorithm SHA256 ./orqestra-1.0.0-rc.10.tgz
New-Item -ItemType Directory ./orqestra-rc10
tar -xzf ./orqestra-1.0.0-rc.10.tgz -C ./orqestra-rc10
Set-Location ./orqestra-rc10/package
npm.cmd ci --omit=dev
~~~

~~~sh
sha256sum -c SHA256SUMS.txt
mkdir orqestra-rc10
tar -xzf ./orqestra-1.0.0-rc.10.tgz -C orqestra-rc10
cd orqestra-rc10/package
npm ci --omit=dev
~~~

The archive includes the product site, dashboard and CLI. npm installs runtime dependencies from the included shrinkwrap. Keep installation folders and configuration private to the service account. Configure a new PostgreSQL database and a dedicated Redis service following [Production deployment](PRODUCTION.md). Keep data directories, credentials, and backups outside the release directory.

Copy .env.example to a private .env for a new local setup, or load protected service environment variables. Set PORT=3001, DASHBOARD_ENABLED=true, SCHEDULER_ENABLED=false, the PostgreSQL runtime URL, a unique JWT secret, and Redis settings. Use ORQESTRA_PROFILE=production for a supervised deployment. Production requires authenticated Redis and separate migration credentials. Run npm run preflight -- --dependencies-only, verify the target identity, and run npm run migrate:status and npm run migrate only with an explicitly supplied MIGRATION_DATABASE_URL. Then run npm run preflight again to verify the full migration ledger.

## Start and check the services

In five separate consoles from the package directory, or with equivalent supervision, run one command from each line:

~~~text
node scripts/service.js api
node scripts/service.js worker
node scripts/service.js dispatcher
node scripts/service.js dlq
node scripts/service.js scheduler
~~~

Check http://127.0.0.1:3001/ready. Open http://127.0.0.1:3001/ for the product site or http://127.0.0.1:3001/dashboard/ for the authenticated workspace. For a fresh production database, provision the first account with signup temporarily enabled in the closed loopback maintenance window as described in [Production deployment](PRODUCTION.md). Start with [the log example](examples/log-workflow.yaml). Use node cli/index.js --help, node cli/index.js health, and node cli/index.js execution history. Reuse the same idempotency key after an ambiguous manual trigger. Use the interactive reference at http://127.0.0.1:3001/docs/api/ or download the [OpenAPI JSON](docs/openapi.json).

Stop intake and the scheduler first, drain work, then send Ctrl+C on Windows or SIGTERM via the Linux supervisor. Follow the deployment and upgrade gates in [Production deployment](PRODUCTION.md). See [CHANGELOG.md](CHANGELOG.md) and [release notices](RELEASE_NOTICES.md).

After startup, try the log-only order-routing workflow and connect your application using a scoped API key. Keep webhook ingress disabled unless the instance has a verified private transport. [Application integration guide](INTEGRATIONS.md)

For opt-in provider sign-in and isolated hosting, use [OAuth setup](OAUTH.md) and [Hosted staging](HOSTED_STAGING.md).
