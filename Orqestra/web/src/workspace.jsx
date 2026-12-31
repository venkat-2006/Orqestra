import { useEffect, useRef, useState } from 'react';
import { Activity, BookOpen, ChevronRight, CircleDot, Command, GitMerge, LayoutDashboard, Layers3, Menu, PanelLeftClose,
  PanelLeftOpen, Settings, Workflow, CalendarClock, Search, X } from 'lucide-react';
import { Brand, ThemeControl } from './identity';
import { useData, Data, Heading, Notice, Status, displayDate } from './components.jsx';
import { DeveloperSettings } from './integrations.jsx';

export const destinations = [
  ['overview','Overview',LayoutDashboard],['workflows','Workflows',Workflow],['executions','Executions',Layers3],
  ['schedules','Schedules',CalendarClock],['templates','Templates',GitMerge],['operations','Operations',Activity],
  ['settings','Settings',Settings]
];

const labels = { github: 'GitHub', google: 'Google' };

function ProviderSettings({ api, session, providers }) {
  const identities = useData(api, '/auth/identities');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();
  return <section className="panel mt-5 grid gap-3"><h2>Connected sign-in methods</h2>
    <Data state={identities}>{({ identities: connected }) => {
      const available = providers.filter(name => !connected.some(identity => identity.provider === name));
      return <>{!connected.length && <p>No providers linked.</p>}
        {connected.map(identity => <form className="grid gap-2" key={identity.provider} onSubmit={async event => {
          event.preventDefault();
          const password = new FormData(event.currentTarget).get('password');
          event.currentTarget.reset();
          setBusy(true);
          setError(undefined);
          try {
            await api('/auth/identities/' + identity.provider, { method: 'DELETE', ...(password && { data: { password } }) });
            location.reload();
          } catch (failure) { setError(failure); setBusy(false); }
        }}>
          <p><strong>{labels[identity.provider]}</strong> · Linked {displayDate(identity.created_at)}</p>
          {session.session !== 'cookie' && <label>Confirm your password to unlink {labels[identity.provider]}
            <input name="password" type="password" autoComplete="current-password" required/></label>}
          <div><button className="button" disabled={busy}>Unlink {labels[identity.provider]}</button></div>
        </form>)}
        {connected.length > 0 && <p className="muted">Unlinking requires a recent sign-in or your current password. It closes your browser sessions.</p>}
        {available.length > 0 && <form className="grid gap-3" onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const selected = data.get('provider');
          const password = data.get('password');
          form.reset();
          setBusy(true);
          setError(undefined);
          try {
            const result = await api('/auth/oauth/' + selected + '/link', { method: 'POST',
              data: password ? { password } : {} });
            const target = new URL(result.authorization_url);
            if (target.origin !== ({ github:'https://github.com', google:'https://accounts.google.com' })[selected]) {
              throw new Error('Provider redirect unavailable.');
            }
            location.assign(target.href);
          } catch (failure) { setError(failure); setBusy(false); }
        }}>
          <label>Provider<select name="provider">
            {available.map(name => <option key={name} value={name}>{labels[name]}</option>)}
          </select></label>
          {session.session !== 'cookie' && <label>Current password<input name="password" type="password"
            autoComplete="current-password" required/></label>}
          <div><button className="button" disabled={busy}>Link sign-in method</button></div>
        </form>}
      </>;
    }}</Data>
    {error && <Notice error={error}/>}
  </section>;
}

function SessionSettings({ api, session }) {
  const [refresh, setRefresh] = useState(0);
  const active = useData(api, '/auth/sessions', refresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();
  async function revoke(id, current = false) {
    setError(undefined);
    setBusy(true);
    try {
      if (id) await api('/auth/sessions/' + id, { method: 'DELETE' });
      else await api('/auth/sessions/revoke-others', { method: 'POST' });
      if (current) location.reload();
      else setRefresh(value => value + 1);
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }
  return <section className="panel mt-5 grid gap-3"><h2>Browser sessions</h2>
    <Data state={active}>{({ sessions }) => sessions.length ? <>
      <ul className="grid gap-3">{sessions.map(row => <li className="grid gap-2" key={row.id}>
        <span>{row.current ? 'This browser' : 'Browser session'} · Signed in {displayDate(row.created_at)} · Expires {displayDate(row.expires_at)}</span>
        <div><button className="button" disabled={busy} onClick={() => revoke(row.id, row.current)}>
          {row.current ? 'Revoke this session' : 'Revoke session'}</button></div>
      </li>)}</ul>
      {session.session === 'cookie' && sessions.length > 1 &&
        <div><button className="button" disabled={busy} onClick={() => revoke()}>Revoke all other sessions</button></div>}
    </> : <p className="muted">There are no active provider browser sessions.</p>}</Data>
    {error && <Notice error={error}/>}
  </section>;
}

function AlertSettings({ api, credentials }) {
  const [refresh, setRefresh] = useState(0);
  const preferences = useData(api, '/execution-alerts', refresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();
  const saved = preferences.data?.preference;
  const [provider, setProvider] = useState();
  const mode = provider ?? saved?.destination?.integration ?? 'slack-message';
  async function update(event, enabled) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const credential = credentials.data?.credentials.find(row => row.id === data.get('credential'));
    setBusy(true);
    setError(undefined);
    try {
      await api('/execution-alerts', { method: 'PUT', data: enabled ? {
        enabled, retry_exhaustion_only: data.get('retry') === 'on',
        destination: { integration: mode, url: mode === 'slack-message' ? 'https://slack.com/api/chat.postMessage' :
          'https://discord.com/api/v10/webhooks/' + data.get('destination'),
        ...(mode === 'slack-message' && { channel: data.get('destination') }),
        credential: { id: credential?.id, version: credential?.version } }
      } : { enabled } });
      setRefresh(value => value + 1);
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }
  return <section className="panel mt-5 grid gap-3"><h2>Execution alerts</h2>
    <Data state={preferences}>{({ available, preference, deliveries }) => <>
      <p className="muted">{available ? 'Send failure notifications to one destination using a versioned vault credential.' :
        'Execution alerts are disabled on this installation.'}</p>
      {available && <form className="grid gap-3" key={JSON.stringify(preference)} onSubmit={event => update(event, true)}>
        <label>Provider<select value={mode} onChange={event => setProvider(event.target.value)}>
          <option value="slack-message">Slack</option><option value="discord-webhook">Discord</option></select></label>
        <label>{mode === 'slack-message' ? 'Slack channel ID' : 'Discord webhook ID'}<input key={mode} name="destination" required
          defaultValue={mode === preference.destination.integration ? (mode === 'slack-message' ?
            preference.destination.channel : preference.destination.url.split('/').at(-1)) : ''}
          pattern={mode === 'slack-message' ? '[CGD][A-Z0-9]{8,31}' : '[0-9]{16,22}'}/></label>
        <label>Vault credential<select name="credential" required defaultValue={preference.destination.credential?.id ?? ''}>
          <option value="">Choose a credential</option>
          {credentials.data?.credentials.filter(row => !row.revoked_at &&
            row.origin === (mode === 'slack-message' ? 'https://slack.com' : 'https://discord.com'))
            .map(row => <option key={row.id} value={row.id}>{row.name} (version {row.version})</option>)}
        </select></label>
        <label className="inline-check"><input type="checkbox" name="retry" defaultChecked={preference.retry_exhaustion_only}/> Only when execution retries are exhausted</label>
        <div><button className="button" disabled={busy}>Save and enable alerts</button></div>
      </form>}
      {preference.enabled && <form onSubmit={event => update(event, false)}><button className="button" disabled={busy}>Turn off alerts</button></form>}
      {deliveries.length > 0 && <ul className="grid gap-2" aria-label="Recent alert deliveries">
        {deliveries.map(row => <li key={row.execution_id}><a href={'#executions/' + row.execution_id}>
          Execution #{row.execution_id}</a> · <Status value={row.state}/> · {row.attempts} attempts</li>)}</ul>}
    </>}</Data>
    {error && <Notice error={error}/>}
  </section>;
}

export function SettingsPage({ api, session, providers }) {
  const usage = useData(api, '/executions/usage');
  const [vaultRefresh, setVaultRefresh] = useState(0);
  const vault = useData(api, '/credentials', vaultRefresh);
  return <><Heading title="Settings" actions={<a className="button" href="/docs/#integrations">Integration guide</a>}>
    Account, execution allowance and integration access.</Heading>
    <section className="panel grid gap-3"><h2>Personal workspace</h2>
      <p>{session.user.email}</p>
      <Data state={usage}>{data => <p className="muted">{data.limit === null ? 'Daily execution quota is off.' :
        data.accepted + ' of ' + data.limit + ' executions admitted today. Resets ' + displayDate(data.resets_at) + '.'}</p>}</Data>
      <p className="muted">{session.session === 'cookie' ? 'This browser session expires after 12 hours.' :
        'The password session stays in memory. Reloading requires sign-in.'}</p>
    </section>
    {providers.length > 0 && <><ProviderSettings api={api} session={session} providers={providers}/><SessionSettings api={api} session={session}/></>}
    <DeveloperSettings api={api} vault={vault} onVaultChange={() => setVaultRefresh(value => value + 1)}/>
    <AlertSettings api={api} credentials={vault}/></>;
}

export function Schedules({ api, scheduler }) {
  const data = useData(api,'/workflows');
  return <><Heading title="Schedules" actions={<a href="#workflows/new" className="button primary">New workflow</a>}>
    Cron configuration and saved upcoming occurrences.</Heading>
    <section className="panel"><p className="muted">Scheduler <Status value={scheduler || 'operator access required'}/> · Expressions follow the scheduler host timezone.</p>
      <Data state={data}>{rows => {
        const schedules = rows.filter(row=>row.trigger_type==='cron');
        return schedules.length ? <div className="table-wrap"><table><thead><tr><th>Workflow</th><th>Expression</th><th>Next occurrence</th><th>Last run</th></tr></thead>
          <tbody>{schedules.map(row=><tr key={row.id}><td><a href={'#workflows/'+row.id}>{row.name}</a></td><td><code>{row.cron_expression}</code></td>
            <td>{row.next_run_at?displayDate(row.next_run_at):'Disabled'}</td><td>{displayDate(row.last_run_at)}</td></tr>)}</tbody></table></div> :
          <p className="muted mt-3">No cron workflows. Select Cron when creating or editing a workflow.</p>;
      }}</Data>
    </section></>;
}

export function Workspace({ section, detail, session, signOut, publicApi, children }) {
  const [collapsed,setCollapsed] = useState(false);
  const [open,setOpen] = useState(false);
  const [search,setSearch] = useState('');
  const [signOutError, setSignOutError] = useState();
  const dialog = useRef(null);
  const searchInput = useRef(null);
  const mobileToggle = useRef(null);
  const sidebar = useRef(null);
  const content = useRef(null);
  const readiness = useData(publicApi,'/ready');
  const items = [...destinations.map(([id,label])=>[label,'#'+id]),['New workflow','#workflows/new'],
    ['Documentation','/docs/'],['OpenAPI','/openapi.json']];
  const matching = items.filter(([label])=>label.toLowerCase().includes(search.trim().toLowerCase()));
  function closeNavigation() {
    setOpen(false);
    mobileToggle.current?.focus();
  }
  function searchKeys(event) {
    const links = [...dialog.current.querySelectorAll('.command-results a')];
    const index = links.indexOf(document.activeElement);
    if (event.key === 'Enter' && document.activeElement === searchInput.current && links.length) {
      event.preventDefault();
      links[0].click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (index < 0 && document.activeElement !== searchInput.current) return;
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? Math.min(index+1,links.length-1) : index-1;
      if (next < 0) searchInput.current?.focus();
      else links[next]?.focus();
    }
  }
  useEffect(()=>{
    if (!open) return;
    sidebar.current?.querySelector('.mobile-close')?.focus();
    const media = matchMedia('(max-width: 760px)');
    const resize = () => { if (!media.matches) setOpen(false); };
    function trapTab(event) {
      if (event.key !== 'Tab' || dialog.current?.open || !media.matches) return;
      const entries = [...sidebar.current.querySelectorAll('a[href], button:not(:disabled), summary')]
        .filter(element=>element.getClientRects().length);
      const first = entries[0], last = entries.at(-1);
      if (!first || !last) return;
      if (!sidebar.current.contains(document.activeElement) || (event.shiftKey && document.activeElement===first) ||
          (!event.shiftKey && document.activeElement===last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    media.addEventListener('change',resize);
    addEventListener('keydown',trapTab);
    return ()=>{media.removeEventListener('change',resize);removeEventListener('keydown',trapTab);};
  },[open]);
  useEffect(()=>{
    function shortcut(e) {
      if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='k') {
        e.preventDefault();
        if (dialog.current?.open) dialog.current.close();
        else if (dialog.current) { dialog.current.showModal(); searchInput.current?.focus(); }
      }
      if(e.key==='Escape' && sidebar.current?.classList.contains('mobile-open')) {
        setOpen(false); mobileToggle.current?.focus();
      }
    }
    addEventListener('keydown',shortcut);
    return ()=>removeEventListener('keydown',shortcut);
  },[]);
  return <div className={'workspace shell'+(collapsed?' collapsed':'')}>
    <a className="skip" href="#workspace-content" onClick={event=>{event.preventDefault();content.current?.focus();}}>Skip to workspace content</a>
    <aside ref={sidebar} id="workspace-sidebar" className={'sidebar workspace-sidebar'+(open?' mobile-open':'')}>
      <div className="workspace-brand"><Brand href="#overview"/>
        <button className="icon-button desktop-collapse" aria-label={collapsed?'Expand sidebar':'Collapse sidebar'} onClick={()=>setCollapsed(!collapsed)}>
          {collapsed?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}</button>
        <button type="button" className="icon-button mobile-close" aria-label="Close workspace navigation" onClick={closeNavigation}><X size={20}/></button></div>
      <nav aria-label="Workspace navigation"><small>Workspace</small>{destinations.map(([id,label,Icon])=>
        <a key={id} href={'#'+id} onClick={()=>{if(open) closeNavigation();}} aria-label={label} title={label} aria-current={section===id?'page':undefined}>
          <Icon size={17}/><span>{label}</span></a>)}
        <small>Resources</small><a href="/docs/" title="Documentation" aria-label="Documentation"><BookOpen size={17}/><span>Documentation</span></a>
      </nav>
      <div className="workspace-user"><span className="avatar" aria-hidden="true">{session.user.email[0].toUpperCase()}</span>
        <details className="user-menu"><summary title={session.user.email}>{session.user.email}</summary><a href="#settings">Settings</a></details>
        <button className="sign-out" onClick={() => signOut().catch(setSignOutError)}>Sign out</button></div>
      {signOutError && <Notice error={signOutError}/>}
    </aside>
    {open&&<button type="button" className="workspace-backdrop" aria-label="Close navigation" onClick={closeNavigation}/>}
    <div className="workspace-body"><header className="workspace-top">
      <button ref={mobileToggle} className="icon-button mobile-nav" aria-label="Open workspace navigation" aria-expanded={open} aria-controls="workspace-sidebar" onClick={()=>setOpen(!open)}>
        {open?<X size={20}/>:<Menu size={20}/>}</button>
      <div className="breadcrumbs"><a href="#overview">Workspace</a><ChevronRight size={13}/>
        <span>{destinations.find(([id])=>id===section)?.[1] || 'Page'}</span>{detail&&<><ChevronRight size={13}/><span>{detail}</span></>}</div>
      <div className="workspace-tools">
        <button className="command-trigger" aria-label="Search workspace" aria-haspopup="dialog" onClick={()=>{dialog.current.showModal();searchInput.current?.focus();}}><Search size={15}/><span>Search workspace</span><kbd><Command size={11}/> K</kbd></button>
        <ThemeControl/><span className="connection" data-state={readiness.data?.status || (readiness.error?'unavailable':'checking')}>
          <CircleDot size={13}/>{readiness.data?.status==='ready'?'Services ready':readiness.error?'Unavailable':'Checking'}</span>
      </div>
    </header>
    <main id="workspace-content" className="content" ref={content} tabIndex={-1}>{children}</main></div>
    <dialog ref={dialog} className="command-dialog" onClose={()=>setSearch('')} onKeyDown={searchKeys} aria-label="Search workspace">
      <div className="command-input"><Search size={18}/><input ref={searchInput} autoFocus value={search} aria-label="Search workspace pages"
        placeholder="Search pages and actions…" aria-describedby="workspace-search-hint" onChange={e=>setSearch(e.target.value)}/>
        <button className="icon-button" aria-label="Close search" onClick={()=>dialog.current.close()}><X size={17}/></button></div>
      <div className="command-results">{matching.map(([label,url])=>
        <a href={url} key={url} onClick={()=>{dialog.current.close();setOpen(false);}}>{label}<ChevronRight size={15}/></a>)}
        {!matching.length&&<p className="command-empty" role="status">No matching pages.</p>}</div>
      <div className="command-footer" id="workspace-search-hint"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>Enter</kbd> Open</span><span><kbd>Esc</kbd> Close</span><span className="command-count" aria-live="polite">{matching.length} {matching.length===1?'result':'results'}</span></div>
    </dialog>
  </div>;
}
