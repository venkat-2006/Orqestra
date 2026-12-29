import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { request } from './client.mjs';
import { Heading, Notice, useData } from './components.jsx';
import { WorkflowEditor, Workflows } from './workflows.jsx';
import { ExecutionDetails, ExecutionHistory, Overview } from './executions.jsx';
import { Operations } from './operations.jsx';
import './theme.css';

const places = [['overview', 'Overview'], ['workflows', 'Workflows'], ['executions', 'Executions'], ['operations', 'Operations']];
const passwordCompletion = { signup: 'new-password', login: 'current-password' };
const currentPage = () => location.hash.slice(1) || 'overview';
const navigate = page => { location.hash = page; };
const publicApi = request;

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true">O</span><span>Orqestra</span></div>;
}

function Auth({ onSession, expired }) {
  const settings = useData(publicApi, '/auth/settings');
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();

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

  return <main className="auth-page">
    <div className="auth-shell">
      <Brand />
      <section className="panel auth-panel">
        <h1>{signup ? 'Create your account' : 'Sign in'}</h1>
        {expired && <Notice>Your session ended. Sign in to continue.</Notice>}
        <form className="mt-5 grid gap-4" onSubmit={submit}>
          <label>Email<input type="email" name="email" autoComplete="username" maxLength="254" required /></label>
          <label>Password<input type="password" name="password" autoComplete={passwordCompletion[signup ? 'signup' : 'login']} required /></label>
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
  const token = session?.token;
  useEffect(() => {
    const update = () => setPage(currentPage());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const signOut = useCallback((timeout = false) => {
    setSession(undefined);
    setOperator('');
    setExpired(timeout);
  }, []);
  const api = useCallback((path, options) => request(path, { ...options, token }).catch(error => {
    if (error.status === 401 && !options?.signal?.aborted && token) {
      setSession(current => current?.token === token ? undefined : current);
      setOperator('');
      setExpired(true);
    }
    throw error;
  }), [token]);
  const operatorApi = useCallback((path, options) => request(path, { ...options, token: operator }), [operator]);
  const heartbeat = useData(operatorApi, operator ? '/ops/status' : null);
  if (!session) return <Auth onSession={setSession} expired={expired} />;

  const [path, query] = page.split('?');
  const [section, id, extra] = path.split('/');
  const validId = id && /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2147483647;
  const filter = new URLSearchParams(query).get('workflow_id');
  const view = () => {
    if (extra) return <Heading title="Page not found" />;
    if (section === 'overview' && !id) return <Overview api={api} />;
    if (section === 'workflows' && !id) return <Workflows api={api} navigate={navigate} />;
    if (section === 'workflows' && (validId || id === 'new')) return <WorkflowEditor key={id}
      id={id === 'new' ? null : id} api={api} session={session} navigate={navigate}
      scheduler={heartbeat.data?.heartbeats?.services?.scheduler?.state} />;
    if (section === 'executions' && !id) return <ExecutionHistory key={filter} api={api} workflow={filter} />;
    if (section === 'executions' && validId) return <ExecutionDetails id={id} key={id} api={api} />;
    if (section === 'operations' && !id) return <Operations operator={operator} setOperator={setOperator}
      operatorApi={operatorApi} publicApi={publicApi} />;
    return <Heading title="Page not found" />;
  };

  return <div className="shell">
    <aside className="sidebar">
      <a href="#overview" aria-label="Orqestra overview"><Brand /></a>
      <nav aria-label="Main navigation">{places.map(([key, label]) =>
        <a key={key} href={'#' + key} aria-current={section === key ? 'page' : undefined}>{label}</a>)}</nav>
      <div className="account">
        <span title={session.user.email}>{session.user.email}</span>
        <button className="button" onClick={() => signOut()}>Sign out</button>
      </div>
    </aside>
    <main className="content">{view()}</main>
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
