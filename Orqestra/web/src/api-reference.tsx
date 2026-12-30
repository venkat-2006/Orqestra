import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, Download } from 'lucide-react';
import { Brand, ThemeControl, VERSION } from './identity';
import { referenceFetch } from './reference-request.mjs';
import { siteOnly, sitePath } from './site-path.mjs';
import './design.css';
import './reference.css';

type Endpoint = { method: string; path: string; summary: string; description?: string };
declare const __ORQESTRA_PUBLIC_ENDPOINTS__: Endpoint[];

function ContractIndex() {
  return <section className="contract-index">
    <h1>Orqestra API</h1>
    <p>Browse the endpoints below or open the full reference for schemas and examples.</p>
    <ul>{__ORQESTRA_PUBLIC_ENDPOINTS__.map(({ method, path, summary, description }) =>
      <li key={method + path}><details><summary><code>{method} {path}</code>
        <span>{summary}</span></summary><p>{description ?? summary}</p></details></li>)}</ul>
  </section>;
}

function Reference() {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('Loading API reference…');
  const [interactive, setInteractive] = useState(!siteOnly);
  useEffect(() => {
    const element = container.current;
    if (!interactive || !element) return;
    let stopped = false;
    let dispose = () => {};
    Promise.all([import('@scalar/api-reference'), import('@scalar/api-reference/style.css')])
      .then(([{ createApiReference }]) => {
      if (stopped) return;
      const config = {
        url: sitePath('/openapi.json'),
        ...(siteOnly ? {} : { servers: [{ url: location.origin, description: 'Current Orqestra instance' }] }),
        documentDownloadType: 'none' as const,
        customFetch: siteOnly ? (input: RequestInfo | URL, init?: RequestInit) => {
          const url = input instanceof Request ? new URL(input.url) : new URL(input, location.href);
          const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
          if (url.href !== new URL(sitePath('/openapi.json'), location.origin).href || method !== 'GET') {
            return Promise.reject(new Error('The public reference does not send API requests'));
          }
          return fetch(url, { credentials: 'omit', redirect: 'error' });
        } : referenceFetch,
        hideTestRequestButton: siteOnly,
        hideClientButton: true,
        showDeveloperTools: 'never' as const,
        hideOpenInAiLinks: true,
        agent: { disabled: true },
        withDefaultFonts: false,
        persistAuth: false,
        persistSelectedClient: false,
        hideDarkModeToggle: true,
        theme: 'none',
        modelsSectionLabel: 'Schemas' as const
      };
      const color = () => document.documentElement.dataset.theme === 'light' ? 'light' as const : 'dark' as const;
      const reference = createApiReference(element, { ...config, forceDarkModeState: color() });
      const observer = new MutationObserver(() => reference.updateConfiguration({ ...config, forceDarkModeState: color() }));
      observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
      dispose = () => { observer.disconnect(); reference.destroy(); };
      setStatus('');
    }).catch(() => { if (!stopped) setStatus('The interactive reference could not load. The OpenAPI JSON remains available.'); });
    return () => { stopped = true; dispose(); };
  }, [interactive]);
  return <>
    <a href="#api" className="skip">Skip to API reference</a>
    <header className="reference-header">
      <Brand />
      <a className="reference-back" href={sitePath('/docs/')}><ArrowLeft size={15}/> Docs</a>
      <span className="reference-version">{VERSION}</span>
      <ThemeControl />
      <a className="p-button ghost" href={sitePath('/openapi.json')} download="orqestra-openapi.json"><Download size={15}/> OpenAPI JSON</a>
    </header>
    <main className="reference-page" id="api">
      <p className="reference-policy">{siteOnly ? 'Browse the API contract and schemas. Use your own Orqestra installation to send requests.' :
        'Test requests use this instance and its real data. Use a test account and confirm mutations before sending.'}</p>
      {siteOnly && <div className="reference-mode">
        <button className="p-button ghost" onClick={() => { setStatus('Loading API reference…'); setInteractive(value => !value); }}>
          {interactive ? 'Return to endpoint list' : 'Open full API reference'}
        </button>
      </div>}
      {interactive ? <>{status && <p className="reference-policy" role="status">{status}</p>}
        <div id="scalar-reference" ref={container} /></> : <ContractIndex/>}
    </main>
  </>;
}
const root = document.getElementById('root');
if (root) createRoot(root).render(<Reference />);
