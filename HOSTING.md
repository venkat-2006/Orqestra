# Orqestra hosting

## Public project site

GitHub Pages serves the project documentation and browser demonstrations on the existing public repository at no monthly charge. The published site can be up to 1 GB, with a soft bandwidth limit of 100 GB per month. The Pages artifact contains the website, playground, template downloads, documentation, brand assets and a read-only API reference with OpenAPI JSON. Dashboard, account, API and queue services run on an Orqestra installation. [Public HTTPS website](https://venkat-2006.github.io/Orqestra/) · [Verified deployment](https://github.com/venkat-2006/Orqestra/actions/runs/52679263285) · [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

The Actions workflow builds the site only after the same commit passes application tests, cross-browser tests, security checks, clean installation and repeatable packaging. A later job confirms that commit is still `main` before using short-lived Pages permissions. The public build verifies the project-path prefix and that dashboard and runtime endpoints are absent. The browser reference only fetches its own specification and does not send requests to an Orqestra instance. [Pages workflow configuration](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

To reproduce the static output, set `ORQESTRA_PUBLIC_ORIGIN` to the public HTTPS project URL, run `npm ci` and `npm run web:public` from `Orqestra/`, then publish only `dist/public-site`. Run `node browser/site-smoke.mjs` with official Playwright Chromium installed to test the local artifact. Pass the live HTTPS project URL to test the deployed build. Private environment files and the package archive are not required by the site. For rollback, restore the last verified site source in a reviewed commit on `main` and publish through the same verification gate.

## Publication checks

Actions verifies every candidate, including the static build at a project prefix and at the origin root. The Pages job compares a fingerprint of tracked web sources, OpenAPI, and npm manifests with the deployed public marker. Superseded commits and unchanged public content skip publication. The publishing job checks both conditions again inside its deployment lock and verifies the marker, routes and version after publication.

The rc.6 Actions audit found no cancelled or pending runs on `main` at the time of inspection. Runs 22 and 24 passed verification and failed the current-main guard after a new commit arrived. Run 23 recorded an unnamed WebKit page error on its first attempt and passed the unchanged rerun. Its original log lacked the location and stack. The browser check now retains that evidence while still rejecting every page error. Older failures involved viewport timing, canvas drag persistence and a Redis test that retried before both API instances had reconnected. Later runs passed after fixes for those cases. [Latest rc.6 checks](https://github.com/venkat-2006/Orqestra/actions/runs/52681924922) · [WebKit attempts](https://github.com/venkat-2006/Orqestra/actions/runs/52679263285)

## Hosted orchestration

The full application requires persistent API, execution worker, dispatcher, scheduler and DLQ processes. Keep PostgreSQL and Redis on private networking with durable storage and verified backups. Put HTTPS at the reverse proxy and expose only the API and web application through it. Use unique hosted credentials, a fresh database, dedicated runtime and migration roles, disabled signup and cron, and an owner account provisioned privately. The public static site is independent of this deployment. [Production runbook](PRODUCTION.md)

| Provider | Fit and current cost boundary |
| --- | --- |
| GitHub Pages | Selected for the static, non-transactional project site. Expected cost is $0 per month within published limits. No process or database hosting. [Limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) |
| Cloudflare Pages | Free static tier supports 500 builds per month. An alternative CDN that requires a separate provider account and deployment authorization. [Limits](https://developers.cloudflare.com/pages/platform/limits/) |
| Vercel | Hobby can serve an eligible personal static project. Request-driven Functions cannot supervise a persistent BullMQ worker. [Pricing](https://vercel.com/pricing) · [Function duration](https://vercel.com/docs/functions/configuring-functions/duration) |
| Render | Free web services can sleep, free PostgreSQL expires after 30 days, and free Key Value is unsuitable for durable job evidence. Persistent workers and durable managed storage require paid sizing. [Free limitations](https://render.com/docs/free) |
| Railway | Free includes $5 of monthly usage and up to 0.5 GB RAM and 0.5 GB volume storage per service. Continuous application and database costs need measurement and a budget. [Plans](https://docs.railway.com/pricing/plans) |
| Fly.io | The free usage allowance requires a card and services can incur usage charges after the allowance. Persistent machines and volumes are available with a billing decision. [Pricing](https://fly.io/pricing/) |
| Oracle Cloud | Always Free compute depends on tenancy and regional capacity. Account creation commonly requires card verification. Suitable only with an existing, authorized account and confirmed eligible capacity. [Free Tier](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm) |
| DigitalOcean | Linux VPS instances can supervise all five roles with local persistent disks and private database listeners. Base plans start at $4 per month before backup charges. That entry configuration has not been sized for Orqestra. [Droplet pricing](https://www.digitalocean.com/pricing/droplets) |

Hosted backend spend is $0 because no hosted runtime resources have been provisioned. No free, authorized persistent environment has been verified for all roles. The Linux service unit and archive remain the deployment path once a suitable environment is available. Keep the recovered Windows installation private and provision fresh hosted data. Use the existing isolated rehearsal and production gates before reopening intake.
