const { existsSync } = require('node:fs');
const path = require('node:path');
const rateLimit = require('@fastify/rate-limit');
const { makeLimiter } = require('./plugins/apiRateLimits');

function dashboardEnabled(env = process.env) {
  const enabled = env.DASHBOARD_ENABLED ?? 'false';
  if (!['true', 'false'].includes(enabled)) throw new Error('DASHBOARD_ENABLED must be true or false');
  return enabled === 'true';
}

async function registerDashboard(app, config) {
  const root = path.resolve(__dirname, '../dist/dashboard');
  if (!existsSync(path.join(root, 'dashboard/index.html'))) throw new Error('Build the dashboard before enabling DASHBOARD_ENABLED');
  await app.register(rateLimit, { global: false });
  const local = makeLimiter(app, config, 'HEALTH', req => req.ip);
  const assets = makeLimiter(app, config, 'WEB_ASSET', req => req.ip);
  app.addHook('onRoute', route => {
    route.config = { ...route.config, apiLiveness: true };
  });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');
    const limit = /^\/(?:assets|brand)\//.test(req.routeOptions.url) ? assets : local;
    await limit(req, reply);
  });
  for (const page of ['dashboard', 'playground', 'templates', 'docs', 'docs/api']) {
    app.get('/' + page, async (_, reply) => reply.redirect('/' + page + '/'));
  }
  await app.register(require('@fastify/static'), {
    root,
    prefix: '/',
    wildcard: false,
    allowedPath: name => /^\/?(?:(?:(?:dashboard|playground|templates|docs(?:\/api)?)\/)?(?:index\.html)?|assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2)|brand\/(?:mark\.svg|app-icon\.svg|studies\.svg|mono-(?:light|dark)\.svg|lockup-(?:light|dark)\.svg|social\.png)|robots\.txt|sitemap\.xml)$/.test(name),
    setHeaders(reply, file) {
      reply.header('Cache-Control', file.endsWith('.html') ? 'no-store' :
        /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
      if (/[\\/]dashboard[\\/]dashboard[\\/]index\.html$/.test(file)) reply.header('X-Robots-Tag', 'noindex, nofollow');
    }
  });
}

module.exports = { dashboardEnabled, registerDashboard };
