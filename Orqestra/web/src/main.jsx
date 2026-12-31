import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Eye, EyeOff } from 'lucide-react';
import { request } from './client.mjs';
import { Heading, Notice, useData } from './components.jsx';
import { Brand, ThemeControl } from './identity';
import { Schedules, SettingsPage, Workspace } from './workspace.jsx';
import './theme.css';
import './design.css';
import './workspace.css';

const select = (load, name) => lazy(() => load().then(module => ({ default: module[name] })));
const workflows = () => import('./workflows.jsx');
const executions = () => import('./executions.jsx');
const WorkflowEditor = select(workflows,'WorkflowEditor');
const Workflows = select(workflows,'Workflows');
const ExecutionDetails = select(executions,'ExecutionDetails');
const ExecutionHistory = select(executions,'ExecutionHistory');
const Overview = select(executions,'Overview');
const Operations = select(() => import('./operations.jsx'),'Operations');
const Templates = select(() => import('./templates.jsx'),'Templates');
const visibilityLabels = { hide: 'Hide password', show: 'Show password' };
const passwordCompletion = { signup: 'new-password', login: 'current-password' };
const currentPage = () => location.hash.slice(1) || 'overview';
const navigate = page => { location.hash = page; };
const publicApi = request;

const providerLabels = { github: 'GitHub', google: 'Google' };

function Auth({ onSession, expired, settings }) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();
  const [visible, setVisible] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setError(undefined);
    setBusy(true);
    try {
      const session = await request(signup ? '/auth/signup' : '/auth/login', { method: 'POST', data });
      form.reset();
      onSession(session);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-page workspace-auth">
    <header className="auth-top"><Brand/><ThemeControl/></header>
    <section className="auth-story"><div className="auth-emblem" aria-hidden="true"><img width="74" height="74" src="/brand/app-icon.svg" alt=""/></div>
      <span className="eyebrow">Workflow workspace</span><h2>Give your workflows a place to work.</h2>
      <p>Design a graph, run automations and inspect each step on your own infrastructure.</p>
      <a href="/playground/" className="button">Explore the playground</a></section>
    <div className="auth-shell">
      <section className="panel auth-panel">
        <span className="eyebrow">Orqestra workspace</span>
        <h1>{signup ? 'Create your account' : 'Sign in'}</h1>
        {expired && <Notice>Your session ended. Sign in to continue.</Notice>}
        {new URLSearchParams(location.search).get('signin') === 'unavailable' &&
          <Notice>Provider sign-in did not complete. Try again or use your password.</Notice>}
        {settings.data?.oauth_providers?.length > 0 && <div className="grid gap-2 mt-5">
          {settings.data.oauth_providers.map(provider => <a className="button" key={provider}
            href={'/auth/oauth/' + provider + '/start'}>Continue with {providerLabels[provider]}</a>)}
        </div>}
        <form className="mt-5 grid gap-4" onSubmit={submit}>
          <label>Email<input type="email" name="email" autoComplete="username" maxLength="254" required /></label>
          <label>Password<input type={visible ? 'text' : 'password'} name="password" autoComplete={passwordCompletion[signup ? 'signup' : 'login']} required /></label>
          <button type="button" className="password-toggle" onClick={()=>setVisible(!visible)}>
            {visible?<EyeOff size={16}/>:<Eye size={16}/>} {visibilityLabels[visible ? 'hide' : 'show']}</button>
          <button type="submit" className="button primary" disabled={busy}>{busy ? 'Working…' : signup ? 'Create account' : 'Sign in'}</button>
        </form>
        {error && <Notice error={error} />}
        {(signup || settings.data?.registration_enabled) && <button type="button" className="link mt-4" onClick={() => { setSignup(!signup); setError(undefined); }}>
          {signup ? 'Back to sign in' : 'Register'}
        </button>}
      </section>
    </div>
  </main>;
}

function App() {
  const [page, setPage] = useState(currentPage);
  const [session, setSession] = useState();
  const [operator, setOperator] = useState('');
  const [expired, setExpired] = useState(false);
  const [lookup, setLookup] = useState(false);
  const settings = useData(publicApi, '/auth/settings');
  const oauthEnabled = Boolean(settings.data?.oauth_providers?.length);
  const token = session?.token;
  useEffect(() => {
    const update = () => setPage(currentPage());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    if (!oauthEnabled) return;
    const control = new AbortController();
    request('/auth/session', { signal: control.signal }).then(current => {
      if (!control.signal.aborted) setSession(existing => existing ?? current);
    }).catch(() => {}).finally(() => { if (!control.signal.aborted) setLookup(true); });
    return () => control.abort();
  }, [oauthEnabled]);
  const signOut = useCallback(async (timeout = false) => {
    if (session?.session === 'cookie' && !timeout) await request('/auth/session', { method: 'DELETE' });
    setSession(undefined);
    setOperator('');
    setExpired(timeout);
  }, [session]);
  const api = useCallback((path, options) => request(path, { ...options, token }).catch(error => {
    if (error.status === 401 && !options?.signal?.aborted && session) {
      setSession(current => current === session ? undefined : current);
      setOperator('');
      setExpired(true);
    }
    throw error;
  }), [token, session]);
  const operatorApi = useCallback((path, options) => request(path, { ...options, token: operator }), [operator]);
  const heartbeat = useData(operatorApi, operator ? '/ops/status' : null);
  if (!session && oauthEnabled && !lookup) return <main className="auth-page"><Notice>Checking workspace session…</Notice></main>;
  if (!session) return <Auth onSession={setSession} expired={expired} settings={settings} />;

  const [path, query] = page.split('?');
  const [section, id, extra] = path.split('/');
  const validId = id && /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2147483647;
  const filter = new URLSearchParams(query).get('workflow_id');
  const executionStatus = new URLSearchParams(query).get('status') === 'failed' ? 'failed' : '';
  const view = () => {
    if (extra) return <Heading title="Page not found" />;
    if (section === 'overview' && !id) return <Overview api={api} publicApi={publicApi} />;
    if (section === 'workflows' && !id) return <Workflows api={api} navigate={navigate} />;
    if (section === 'workflows' && (validId || id === 'new')) return <WorkflowEditor key={id}
      id={id === 'new' ? null : id} api={api} session={session} navigate={navigate}
      templateId={new URLSearchParams(query).get('template')}
      scheduler={heartbeat.data?.heartbeats?.services?.scheduler?.state} />;
    if (section === 'executions' && !id) return <ExecutionHistory key={filter + executionStatus}
      api={api} workflow={filter} initialStatus={executionStatus} />;
    if (section === 'executions' && validId) return <ExecutionDetails id={id} key={id} api={api} />;
    if (section === 'operations' && !id) return <Operations operator={operator} setOperator={setOperator}
      operatorApi={operatorApi} publicApi={publicApi} />;
    if (section === 'schedules' && !id) return <Schedules api={api} scheduler={heartbeat.data?.heartbeats?.services?.scheduler?.state}/>;
    if (section === 'templates' && !id) return <Templates inside/>;
    if (section === 'settings' && !id) return <SettingsPage api={api} session={session} providers={settings.data?.oauth_providers ?? []}/>;
    return <Heading title="Page not found" />;
  };

  return <Workspace section={section} detail={validId ? '#' + id : id} session={session} signOut={signOut} publicApi={publicApi}>
    <Suspense fallback={<Notice>Loading workspace…</Notice>}>{view()}</Suspense>
  </Workspace>;
}

createRoot(document.getElementById('root')).render(<App />);
