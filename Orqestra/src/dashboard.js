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
  if (!existsSync(path.join(root, 'index.html'))) throw new Error('Build the dashboard before enabling DASHBOARD_ENABLED');
  await app.register(rateLimit, { global: false });
  const local = makeLimiter(app, config, 'HEALTH', req => req.ip);
  app.addHook('onRoute', route => {
    route.config = { ...route.config, apiLiveness: true };
  });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');
    await local(req, reply);
  });
  app.get('/dashboard', async (_, reply) => reply.redirect('/dashboard/'));
  await app.register(require('@fastify/static'), {
    root,
    prefix: '/dashboard/',
    wildcard: false,
    allowedPath: name => name === '/' || /^(?:\/?index\.html|\/?assets\/[A-Za-z0-9_.-]+\.(?:js|css))$/.test(name),
    setHeaders(reply, file) {
      reply.header('Cache-Control', file.endsWith('.html') ? 'no-store' : 'public, max-age=31536000, immutable');
    }
  });
}

module.exports = { dashboardEnabled, registerDashboard };
