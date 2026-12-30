import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { Header, Footer } from './public-chrome.jsx';
import { sitePath } from './site-path.mjs';
import './design.css';
import './public.css';

const pages = {
  playground: lazy(() => import('./playground')),
  templates: lazy(() => import('./templates.jsx')),
  docs: lazy(() => import('./docs.jsx'))
};
const path = location.pathname.slice(sitePath('/').length).split('/')[0];
const Page = pages[path] || pages.docs;
function Site() {
  return <><a className="skip" href="#content">Skip to content</a><Header/><main id="content">
    <Suspense fallback={<div className="wrap page-intro" role="status">Loading…</div>}><Page/></Suspense>
  </main><Footer/></>;
}

createRoot(document.getElementById('root')).render(<Site/>);
