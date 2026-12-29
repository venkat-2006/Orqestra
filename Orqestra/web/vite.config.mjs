import { createServer, defineConfig } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const target = process.env.ORQESTRA_DEV_API ?? 'http://127.0.0.1:3001';
const root = new URL('.', import.meta.url);
const pages = ['', 'playground/', 'templates/', 'docs/', 'docs/api/', 'dashboard/'];
const publicOrigin = process.env.ORQESTRA_PUBLIC_ORIGIN;
let developmentServer;
const staticHome = {
  name: 'orqestra-static-home',
  configureServer(server) { developmentServer = server; },
  async transformIndexHtml(html, context) {
    if (!['/', '/index.html'].includes(context.path)) return html;
    const temporary = !developmentServer && await createServer({
      configFile: false, root: fileURLToPath(root), plugins: [react()],
      appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }
    });
    try {
      const { default: HomeDocument } = await (developmentServer || temporary).ssrLoadModule('/src/home-document.jsx');
      return html.replace('<div id="root"></div>', () => '<div id="root">' + renderToStaticMarkup(createElement(HomeDocument)) + '</div>');
    } finally { if (temporary) await temporary.close(); }
  }
};
const origin = publicOrigin ? new URL(publicOrigin) : null;
if (origin && (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search ||
  origin.hash || origin.username || origin.password)) throw new Error('ORQESTRA_PUBLIC_ORIGIN must be an HTTPS origin');
const indexMetadata = {
  name: 'orqestra-index-metadata',
  transformIndexHtml(html, { path }) {
    if (!origin || path.startsWith('/dashboard/')) return html;
    const url = new URL(path.replace(/index\.html$/, ''), origin).href;
    return { html: html.replace('content="/brand/social.png"', 'content="' + origin.origin + '/brand/social.png"'),
      tags: [{ tag: 'link', attrs: { rel: 'canonical', href: url } },
        { tag: 'meta', attrs: { property: 'og:url', content: url } }] };
  },
  generateBundle() {
    if (!origin) return;
    this.emitFile({ type: 'asset', fileName: 'sitemap.xml',
      source: '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        pages.filter(page => page !== 'dashboard/').map(page => '<url><loc>' + origin.href + page + '</loc></url>').join('') + '</urlset>' });
  }
};
export default defineConfig({
  root: fileURLToPath(root),
  plugins: [react(), tailwind(), staticHome, indexMetadata],
  build: { outDir: '../dist/dashboard', emptyOutDir: true,
    rolldownOptions: { input: pages.map(page => fileURLToPath(new URL(page + 'index.html', root))) } },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: Object.fromEntries(['/auth', '/protected', '/workflows', '/executions', '/ops', '/ready', '/live', '/health', '/openapi.json']
      .map(route => [route, target]))
  }
});
