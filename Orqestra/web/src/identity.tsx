import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Copy, Monitor, Moon, Sun } from 'lucide-react';
import rawPackage from '../../package.json';

export const VERSION = rawPackage.version;
export const REPO = 'https://github.com/venkat-2006/Orqestra';
export const repositoryFile = (file: string) => REPO + '/blob/main/' + file;

type Theme = 'system' | 'dark' | 'light';
const preference = (): Theme => {
  try {
    const value = localStorage.getItem('orqestra:theme');
    if (value === 'dark' || value === 'light' || value === 'system') return value;
  } catch { /* use the device default if storage is unavailable */ }
  return 'dark';
};
const scheme = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = (theme: Theme) => {
  document.documentElement.dataset.theme = theme === 'system' ? (scheme.matches ? 'dark' : 'light') : theme;
};
applyTheme(preference());

export function ThemeControl() {
  const [theme, setTheme] = useState(preference);
  useEffect(() => {
    const update = () => applyTheme(theme);
    update();
    scheme.addEventListener('change', update);
    return () => scheme.removeEventListener('change', update);
  }, [theme]);
  const Icon = { system: Monitor, light: Sun, dark: Moon }[theme];
  return <label className="theme-control" title="Color theme"><Icon size={16} aria-hidden="true" />
    <select aria-label="Color theme" value={theme} onChange={event => {
      const next = event.target.value as Theme;
      try { localStorage.setItem('orqestra:theme', next); } catch { /* session only */ }
      setTheme(next);
    }}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select>
  </label>;
}
export function Brand({ href = '/' }: { href?: string }) {
  return <a className="identity" href={href} aria-label="Orqestra home">
    <img width="33" height="33" src="/brand/mark.svg" alt="" /><span>Orqestra</span>
  </a>;
}

type CodeProps = { title?: string; value: string };
const syntax = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:npm|node|curl|POST|GET|true|false|null|orqestra\/v1)\b|--[\w-]+|\b\d+(?:\.\d+)?\b)/g;
export function Code({ title = 'Code', value }: CodeProps) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 2200);
    return () => clearTimeout(timer);
  }, [feedback]);
  return <div className="code-panel">
    <div className="code-bar"><span>{title}</span><button type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(value); setFeedback('Copied'); }
      catch { setFeedback('Select the text to copy it'); }
    }}><span aria-live="polite">{feedback || 'Copy'}</span>{feedback === 'Copied' ? <Check size={14}/> : <Copy size={14}/>}</button></div>
    <pre><code>{value.split(syntax).map((text, index) => index % 2
      ? <span key={index} className="code-token">{text}</span> : text)}</code></pre>
  </div>;
}

export function External({ href, children }: { href: string; children: React.ReactNode }) {
  return <a className="external" href={href}>{children}<ArrowUpRight size={14} aria-hidden="true" /></a>;
}
