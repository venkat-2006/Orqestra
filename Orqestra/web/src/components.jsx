import { useEffect, useState } from 'react';
import { errorText } from './client.mjs';

export function useData(api, path, refresh) {
  const [state, setState] = useState({});
  useEffect(() => {
    if (!path) return;
    const control = new AbortController();
    api(path, { signal: control.signal }).then(data => {
      if (!control.signal.aborted) setState({ path, data });
    }, error => {
      if (!control.signal.aborted) setState({ path, error });
    });
    return () => control.abort();
  }, [api, path, refresh]);
  return state.path === path ? state : {};
}

export function Notice({ error, children }) {
  return <p role={error ? 'alert' : 'status'} className={error ? 'notice error' : 'notice'}>{error ? errorText(error) : children}</p>;
}

export function Data({ state, children }) {
  if (state.error) return <Notice error={state.error} />;
  return state.data === undefined ? <Notice>Loading…</Notice> : children(state.data);
}

export function Status({ value }) {
  const tone = ['success', 'ready', 'healthy', 'alive'].includes(value) ? 'good' :
    ['failed', 'uncertain', 'stale', 'down', 'unavailable'].includes(value) ? 'bad' :
    ['running', 'active'].includes(value) ? 'active' :
    ['pending', 'queued', 'paused', 'retrying'].includes(value) ? 'waiting' : 'neutral';
  return <span className={'status ' + tone}>{String(value ?? 'unknown').replaceAll('_', ' ')}</span>;
}

export function Heading({ title, actions, children }) {
  return <header className="page-heading">
    <div><h1>{title}</h1>{children && <p className="muted mt-2">{children}</p>}</div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>;
}

export function displayDate(value) {
  return value ? new Date(value).toLocaleString() : '—';
}

export function Json({ value }) {
  return <pre className="json">{JSON.stringify(value, null, 2)}</pre>;
}

export function downloadFile(contents, filename, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
