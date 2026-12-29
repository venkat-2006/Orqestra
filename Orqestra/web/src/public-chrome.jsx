import { useState } from 'react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { Brand, External, REPO, repositoryFile, ThemeControl, VERSION } from './identity';

const links = [['/#product','Product'], ['/playground/','Playground'], ['/templates/','Templates'],
  ['/docs/','Docs'], ['/docs/api/','API reference']];

export function Header() {
  const [expanded,setExpanded] = useState(false);
  return <header className="site-header"><div className="site-nav wrap" onKeyDown={e => { if (e.key === 'Escape') setExpanded(false); }}>
    <Brand />
    <button type="button" className="nav-toggle p-button ghost" aria-expanded={expanded} aria-controls="site-nav"
      aria-label={expanded ? 'Close navigation' : 'Open navigation'} onClick={() => setExpanded(!expanded)}>
      {expanded ? <X size={20}/> : <Menu size={20}/>}
    </button>
    <nav id="site-nav" className={expanded ? 'nav-links expanded' : 'nav-links'} aria-label="Product navigation">
      {links.map(([url,label]) => <a key={url} href={url} aria-current={globalThis.location?.pathname === url ? 'page' : undefined}
        onClick={() => setExpanded(false)}>{label}</a>)}
    </nav>
    <div className="nav-actions"><ThemeControl/><a className="nav-source" href={REPO}>GitHub <ArrowUpRight size={13}/></a>
      <a className="p-button ghost" href="/dashboard/">Sign in</a></div>
  </div></header>;
}
export function Footer() {
  return <footer className="site-footer"><div className="wrap footer-inner">
    <div><Brand/><p>Workflow automation on your infrastructure.</p></div>
    <div><strong>Product</strong><a href="/#product">Overview</a><a href="/playground/">Playground</a><a href="/templates/">Templates</a></div>
    <div><strong>Developers</strong><a href="/docs/">Documentation</a><a href="/docs/api/">API reference</a><a href="/docs/#installation">Installation</a></div>
    <div><strong>Project</strong><External href={REPO}>Repository</External><External href={repositoryFile('CHANGELOG.md')}>Changelog</External>
      <External href={repositoryFile('SECURITY.md')}>Security</External></div>
  </div><div className="wrap footer-meta"><span>Orqestra {VERSION}</span><a href={repositoryFile('RELEASE_NOTICES.md')}>Release and licensing status</a></div></footer>;
}
