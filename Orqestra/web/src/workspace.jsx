import { useEffect, useRef, useState } from 'react';
import { Activity, BookOpen, ChevronRight, CircleDot, Command, GitMerge, LayoutDashboard, Layers3, Menu, PanelLeftClose,
  PanelLeftOpen, Settings, Workflow, CalendarClock, Search, X } from 'lucide-react';
import { Brand, ThemeControl } from './identity';
import { useData, Data, Heading, Status, displayDate } from './components.jsx';
import { DeveloperSettings } from './integrations.jsx';

export const destinations = [
  ['overview','Overview',LayoutDashboard],['workflows','Workflows',Workflow],['executions','Executions',Layers3],
  ['schedules','Schedules',CalendarClock],['templates','Templates',GitMerge],['operations','Operations',Activity],
  ['settings','Settings',Settings]
];

export function SettingsPage({ api }) {
  return <><Heading title="Settings">Preferences for this workspace on this device.</Heading>
    <section className="panel settings-row"><div><h2>Appearance</h2><p className="muted">Match your system or choose a theme.</p></div><ThemeControl/></section>
    <section className="panel settings-row mt-5"><div><h2>Session</h2><p className="muted">Workspace credentials stay in memory. A page reload requires sign-in.</p></div></section>
    <DeveloperSettings api={api}/></>;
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
  const dialog = useRef(null);
  const readiness = useData(publicApi,'/ready');
  const items = [...destinations.map(([id,label])=>[label,'#'+id]),['New workflow','#workflows/new'],
    ['Documentation','/docs/'],['OpenAPI','/openapi.json']];
  useEffect(()=>{
    function shortcut(e) {
      if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='k') {
        e.preventDefault();
        if(dialog.current.open) dialog.current.close();else dialog.current.showModal();
      }
      if(e.key==='Escape')setOpen(false);
    }
    addEventListener('keydown',shortcut);
    return ()=>removeEventListener('keydown',shortcut);
  },[]);
  return <div className={'workspace shell'+(collapsed?' collapsed':'')}>
    <a className="skip" href="#workspace-content">Skip to workspace content</a>
    <aside className={'sidebar workspace-sidebar'+(open?' mobile-open':'')}>
      <div className="workspace-brand"><Brand href="#overview"/>
        <button className="icon-button desktop-collapse" aria-label={collapsed?'Expand sidebar':'Collapse sidebar'} onClick={()=>setCollapsed(!collapsed)}>
          {collapsed?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}</button></div>
      <nav aria-label="Workspace navigation"><small>Workspace</small>{destinations.map(([id,label,Icon])=>
        <a key={id} href={'#'+id} onClick={()=>setOpen(false)} aria-label={label} title={label} aria-current={section===id?'page':undefined}>
          <Icon size={17}/><span>{label}</span></a>)}
        <small>Resources</small><a href="/docs/" title="Documentation"><BookOpen size={17}/><span>Documentation</span></a>
      </nav>
      <div className="workspace-user"><span className="avatar" aria-hidden="true">{session.user.email[0].toUpperCase()}</span>
        <details className="user-menu"><summary title={session.user.email}>{session.user.email}</summary><a href="#settings">Settings</a></details>
        <button className="sign-out" onClick={()=>signOut()}>Sign out</button></div>
    </aside>
    {open&&<button type="button" className="workspace-backdrop" aria-label="Close navigation" onClick={()=>setOpen(false)}/>}
    <div className="workspace-body"><header className="workspace-top">
      <button className="icon-button mobile-nav" aria-label="Open workspace navigation" aria-expanded={open} onClick={()=>setOpen(!open)}>
        {open?<X size={20}/>:<Menu size={20}/>}</button>
      <div className="breadcrumbs"><a href="#overview">Workspace</a><ChevronRight size={13}/>
        <span>{destinations.find(([id])=>id===section)?.[1] || 'Page'}</span>{detail&&<><ChevronRight size={13}/><span>{detail}</span></>}</div>
      <div className="workspace-tools">
        <button className="command-trigger" onClick={()=>dialog.current.showModal()}><Search size={15}/><span>Search workspace</span><kbd><Command size={11}/> K</kbd></button>
        <ThemeControl/><span className="connection" data-state={readiness.data?.status || (readiness.error?'unavailable':'checking')}>
          <CircleDot size={13}/>{readiness.data?.status==='ready'?'Services ready':readiness.error?'Unavailable':'Checking'}</span>
      </div>
    </header>
    <main id="workspace-content" className="content" tabIndex={-1}>{children}</main></div>
    <dialog ref={dialog} className="command-dialog" onClose={()=>setSearch('')} aria-label="Search workspace">
      <div className="command-input"><Search size={18}/><input autoFocus value={search} aria-label="Search workspace pages"
        placeholder="Search pages and actions…" onChange={e=>setSearch(e.target.value)}/>
        <button className="icon-button" aria-label="Close search" onClick={()=>dialog.current.close()}><X size={17}/></button></div>
      <div className="command-results">{items.filter(([label])=>label.toLowerCase().includes(search.toLowerCase())).map(([label,url])=>
        <a href={url} key={url} onClick={()=>{dialog.current.close();setOpen(false);}}>{label}<ChevronRight size={15}/></a>)}
        {!items.some(([label])=>label.toLowerCase().includes(search.toLowerCase()))&&<p>No matching pages.</p>}</div>
    </dialog>
  </div>;
}
