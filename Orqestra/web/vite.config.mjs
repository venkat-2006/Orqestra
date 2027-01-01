import { createServer, defineConfig } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import notices from '../scripts/browser-notices.js';
import publicPolicy from '../scripts/public-policy.js';

const target = process.env.ORQESTRA_DEV_API ?? 'http://127.0.0.1:3001';
const root = new URL('.', import.meta.url);
const supportedMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const flowResize = {
  name: 'orqestra-flow-resize',
  enforce: 'pre',
  transform(code, id) {
    if (!id.replaceAll('\\', '/').endsWith('/node_modules/@xyflow/react/dist/index.js')) return;
    const constructors = /\bnew ResizeObserver\b/g;
    // Fail explicitly when upgrading the pinned React Flow distribution.
    if ([...code.matchAll(constructors)].length !== 2) throw new Error('Review the React Flow resize adapter after upgrading');
    return 'import { FlowResizeObserver } from "/src/flow-resize-observer.mjs";\n' +
      code.replace(constructors, 'new FlowResizeObserver');
  }
};
export default defineConfig(({ mode }) => {
  const siteOnly = mode === 'public-site';
  const publicNotices = {
    name: 'orqestra-public-notices',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'license.txt',
        source: readFileSync(new URL('../../LICENSE', import.meta.url)) });
      this.emitFile({ type: 'asset', fileName: 'third-party-notices.txt', source: notices.browserNotices() });
    }
  };
  const pages = ['', 'playground/', 'templates/', 'docs/', 'docs/api/'];
  if (!siteOnly) pages.push('dashboard/');
  const publicOrigin = process.env.ORQESTRA_PUBLIC_ORIGIN;
  if (siteOnly && !publicOrigin) throw new Error('Set ORQESTRA_PUBLIC_ORIGIN to the HTTPS project site URL');
  const origin = publicOrigin ? new URL(publicOrigin) : null;
  if (origin && (origin.protocol !== 'https:' || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(origin.pathname) ||
    (!siteOnly && origin.pathname !== '/') || origin.search || origin.hash || origin.username || origin.password)) {
    throw new Error('Invalid Orqestra public site URL');
  }
  if (origin && !origin.pathname.endsWith('/')) origin.pathname += '/';
  const fallbackCanonical = process.env.ORQESTRA_FALLBACK_CANONICAL;
  const primary = fallbackCanonical ? new URL(fallbackCanonical) : origin;
  if (fallbackCanonical && (!siteOnly || primary.protocol !== 'https:' || primary.href !== primary.origin + '/')) {
    throw new Error('The fallback canonical URL must be a public HTTPS root');
  }
  const base = siteOnly ? origin.pathname : '/';
  const contract = siteOnly ? JSON.parse(readFileSync(new URL('../docs/openapi.json', root), 'utf8')) : null;
  const endpoints = contract ? Object.entries(contract.paths).flatMap(([path, operations]) =>
    Object.entries(operations).filter(([method]) => supportedMethods.has(method))
      .map(([method, { summary, description }]) => ({ method: method.toUpperCase(), path, summary, description }))) : [];
  let developmentServer;
  const staticHome = {
    name: 'orqestra-static-home',
    configureServer(server) { developmentServer = server; },
    async transformIndexHtml(html, context) {
      if (!['/', '/index.html'].includes(context.path)) return html;
      const temporary = !developmentServer && await createServer({
        configFile: false, root: fileURLToPath(root), plugins: [react()], mode, base,
        appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }
      });
      try {
        const { default: HomeDocument } = await (developmentServer || temporary).ssrLoadModule('/src/home-document.jsx');
        return html.replace('<div id="root"></div>', () => '<div id="root">' + renderToStaticMarkup(createElement(HomeDocument)) + '</div>');
      } finally { if (temporary) await temporary.close(); }
    }
  };
  const indexMetadata = {
    name: 'orqestra-index-metadata',
    transformIndexHtml(html, { path }) {
      if (!origin || path.startsWith('/dashboard/')) return html;
      const url = new URL(path.replace(/^\//, '').replace(/index\.html$/, ''), primary).href;
      const image = new URL('brand/social.png', primary).href;
      const policy = { tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy',
        content: publicPolicy.contentSecurityPolicy } };
      return { html: html.replace('content="/brand/social.png"', 'content="' + image + '"'),
        tags: [{ tag: 'link', attrs: { rel: 'canonical', href: url } },
          { tag: 'meta', attrs: { property: 'og:url', content: url } },
          { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
          { tag: 'meta', attrs: { name: 'twitter:image', content: image } }, ...(siteOnly ? [policy] : []),
          ...(fallbackCanonical ? [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex, follow' } }] : [])] };
    },
    generateBundle() {
      if (!origin) return;
      if (siteOnly) {
        const schema = { ...contract, servers: [] };
        this.emitFile({ type: 'asset', fileName: 'openapi.json', source: JSON.stringify(schema, null, 2) + '\n' });
        this.emitFile({ type: 'asset', fileName: '.nojekyll', source: '' });
        const robots = readFileSync(new URL('public/robots.txt', root), 'utf8');
        this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots.trimEnd() + '\nSitemap: ' +
          new URL('sitemap.xml', primary).href + '\n' });
        this.emitFile({ type: 'asset', fileName: '404.html', source: '<!doctype html><html lang="en"><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width"><meta name="robots" content="noindex">' +
          '<title>Page unavailable · Orqestra</title><main><h1>Page unavailable</h1>' +
          '<p><a href="' + origin.pathname + '">Return to Orqestra</a></p></main></html>' });
      }
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml',
        source: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          pages.filter(page => page !== 'dashboard/').map(page => '<url><loc>' + primary.href + page + '</loc></url>').join('') + '</urlset>' });
    }
  };
  return {
    root: fileURLToPath(root),
    define: { __ORQESTRA_PUBLIC_ENDPOINTS__: JSON.stringify(endpoints) },
    base,
    plugins: [flowResize, react(), tailwind(), staticHome, indexMetadata, ...(siteOnly ? [publicNotices] : [])],
    optimizeDeps: { exclude: ['@xyflow/react'] },
    build: { outDir: siteOnly ? '../dist/public-site' : '../dist/dashboard', emptyOutDir: true,
      rolldownOptions: { input: pages.map(page => fileURLToPath(new URL(page + 'index.html', root))) } },
    server: {
      host: '127.0.0.1', port: 5173, strictPort: true,
      proxy: Object.fromEntries(['/auth', '/api-keys', '/credentials', '/hooks', '/protected', '/workflows', '/executions', '/ops', '/ready', '/live', '/health', '/openapi.json']
        .map(route => [route, target]))
    }
  };
});
