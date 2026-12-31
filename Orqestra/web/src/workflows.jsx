import { lazy, Suspense, useEffect, useState } from 'react';
import { arrange, deleteStep, renameStep } from './graph.mjs';
import { Data, Heading, Notice, Status, displayDate, downloadFile, useData } from './components.jsx';
import { runWorkflow } from './client.mjs';
import { connectDependency } from './simulation.mjs';
import { workflowChanges } from './workflow-changes.mjs';
import { InputAuthoring } from './input-authoring.jsx';
import { RevisionHistory } from './revision-history.jsx';
import { WebhookSettings } from './integrations.jsx';
import { templateById, workflowDocument } from './catalog.mjs';
import { Code } from './identity';
import { stringify } from 'yaml';

const empty = { name: '', trigger_type: 'manual', config: { steps: [{ id: 'log', type: 'log', message: '' }] } };
const Flow = lazy(() => import('./flow'));

export function Workflows({ api, navigate }) {
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();
  const [file, setFile] = useState();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('recent');
  const [view, setView] = useState('list');
  const [page, setPage] = useState(0);
  const state = useData(api, '/workflows', refresh);
  const items = (state.data ?? []).filter(row => (filter==='all'||row.trigger_type===filter) &&
    row.name.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>sort==='name'?a.name.localeCompare(b.name):b.id-a.id);
  const visible = items.slice(page * 12,(page + 1)*12);

  async function importWorkflow(event) {
    event.preventDefault();
    if (!file || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (file.size > 262144) throw new Error('Workflow document exceeds 256 KiB.');
      const format = /\.ya?ml$/i.test(file.name) ? 'yaml' : 'json';
      const workflow = await api('/workflows/import', { method: 'POST', data: { format, document: await file.text() } });
      setRefresh(value => value + 1);
      navigate('workflows/' + workflow.id);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Heading title="Workflows" actions={<a className="button primary" href="#workflows/new">New workflow</a>} />
    <div className="panel">
      <div className="workspace-filters workflow-filters">
        <input aria-label="Search workflows" placeholder="Search workflows" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
        <select aria-label="Filter workflow trigger" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>
          <option value="all">All triggers</option><option value="manual">Manual</option><option value="cron">Cron</option><option value="webhook">Legacy webhook</option>
        </select><select aria-label="Sort workflows" value={sort} onChange={e=>{setSort(e.target.value);setPage(0);}}>
          <option value="recent">Newest first</option><option value="name">Name A–Z</option></select>
        <div className="view-switch" role="group" aria-label="Workflow layout"><button className="button" aria-pressed={view==='list'} onClick={()=>setView('list')}>List view</button><button className="button" aria-pressed={view==='grid'} onClick={()=>setView('grid')}>Card view</button></div>
        {(search||filter!=='all'||sort!=='recent')&&<button className="button" onClick={()=>{setSearch('');setFilter('all');setSort('recent');setPage(0);}}>Clear filters</button>}
      </div>
      {state.data&&<p className="list-summary" role="status">{items.length} {items.length===1?'workflow':'workflows'}{items.length!==state.data.length?' of '+state.data.length:''}</p>}
      <Data state={state}>{rows => rows.length ? !visible.length ? <Notice>No workflows match the current filters.</Notice> :
        view==='grid' ? <div className="workflow-cards">{visible.map(workflow=><article key={workflow.id}>
          <a href={'#workflows/'+workflow.id}>{workflow.name}</a><Status value={workflow.trigger_type === 'cron' && !workflow.next_run_at ? 'paused' : workflow.trigger_type}/>
          <p className="muted">{workflow.config?.steps?.length ?? '—'} steps · Last run {displayDate(workflow.latest_execution_at)}</p></article>)}</div> :
        <div className="table-wrap"><table>
        <thead><tr><th>Workflow</th><th>Trigger</th><th>Steps</th><th>Last execution</th><th>Next occurrence</th></tr></thead>
        <tbody>{visible.map(workflow => <tr key={workflow.id}>
          <td><a href={'#workflows/' + workflow.id}>{workflow.name}</a></td>
          <td><Status value={workflow.trigger_type === 'cron' && !workflow.next_run_at ? 'paused' : workflow.trigger_type} /></td>
          <td>{workflow.config?.steps?.length ?? '—'}</td><td>{displayDate(workflow.latest_execution_at)}</td><td>{displayDate(workflow.next_run_at)}</td>
        </tr>)}</tbody>
      </table></div> : <Notice>Create a workflow or import a JSON or YAML document to get started.</Notice>}</Data>
      {items.length>12&&<div className="workspace-pagination"><span>{page*12+1}–{Math.min((page+1)*12,items.length)} of {items.length}</span>
        <button className="button" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
        <button className="button" disabled={(page+1)*12>=items.length} onClick={()=>setPage(page+1)}>Next</button></div>}
    </div>
    <form className="panel mt-5" onSubmit={importWorkflow}>
      <h2>Import workflow</h2>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label>JSON or YAML file<input type="file" accept=".json,.yaml,.yml" onChange={event => setFile(event.target.files[0])} /></label>
        <button className="button" type="submit" disabled={!file || busy}>Import</button>
      </div>
      {error && <Notice error={error} />}
    </form>
  </>;
}

function StepForm({ step, steps, actions, inputs, credentials, update, remove, duplicate }) {
  const { id: _id, type: _type, depends_on: _depends, when, join, credential, ...settings } = step;
  const [id, setId] = useState(step.id);
  const [type, setType] = useState(step.type);
  const [deps, setDeps] = useState(step.depends_on || []);
  const [config, setConfig] = useState(JSON.stringify(settings, null, 2));
  const [fields, setFields] = useState(Array.isArray(settings.fields) ? settings.fields.join(', ') : 'message');
  const [branch, setBranch] = useState(when?.branch || '');
  const [path, setPath] = useState(when?.path || 'then');
  const [merge, setMerge] = useState(join === 'any-selected');
  const [credentialRef, setCredentialRef] = useState(credential ? credential.id + ':' + credential.version : '');
  const [error, setError] = useState();
  const branchSources = steps.filter(candidate => candidate.type === 'branch' && deps.includes(candidate.id));
  const activeCredentials = credentials.filter(item => !item.revoked_at);
  const availableInputs = type === 'select-fields' && deps.length === 1 &&
    steps.some(candidate => candidate.id === deps[0] && candidate.type === 'workflow-inputs') ? inputs : [];
  function apply(event) {
    event.preventDefault();
    try {
      const value = type === 'workflow-inputs' ? {} : type === 'select-fields' ?
        {fields:fields.split(',').map(value=>value.trim()).filter(Boolean)} : JSON.parse(config);
      if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Action configuration must be a JSON object.');
      const [credentialId, version] = credentialRef.split(':');
      update({ ...value, id, type, depends_on: type === 'workflow-inputs' ? [] : deps,
        ...(type !== 'workflow-inputs' && branchSources.some(item => item.id === branch) && { when: { branch, path } }),
        ...(type !== 'workflow-inputs' && merge && deps.length > 1 && { join: 'any-selected' }),
        ...(type === 'http' && credentialId && { credential: { id: credentialId, version: Number(version) } }) });
      setError(undefined);
    } catch (failure) {
      setError(failure);
    }
  }
  return <form className="step-form" onSubmit={apply}>
    <h3>Step configuration</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Step ID<input required value={id} onChange={e => setId(e.target.value)} /></label>
      <div className="grid gap-1"><label htmlFor="step-action">Action</label><select id="step-action" value={type} onChange={e => setType(e.target.value)}>
        {[...new Set([type, ...actions])].map(action => <option key={action}>{action}</option>)}
      </select></div>
    </div>
    {type !== 'workflow-inputs' && <fieldset><legend>Depends on</legend>
      {steps.length === 1 ? <p className="muted">No other steps.</p> : <div className="flex flex-wrap gap-3">
        {steps.filter(candidate => candidate.id !== step.id).map(candidate =>
          <label className="inline-check" key={candidate.id}>
            <input type="checkbox" checked={deps.includes(candidate.id)}
              onChange={e => setDeps(e.target.checked ? [...deps, candidate.id] : deps.filter(dep => dep !== candidate.id))} />
            {candidate.id}
          </label>)}
      </div>}
    </fieldset>}
    {branchSources.length > 0 && <div className="grid gap-3 sm:grid-cols-2">
      <label>Branch dependency<select value={branch} onChange={event => setBranch(event.target.value)}>
        <option value="">Any selected path</option>{branchSources.map(item => <option key={item.id}>{item.id}</option>)}
      </select></label>
      {branch && <label>Required branch path<select value={path} onChange={event => setPath(event.target.value)}>
        <option value="then">Then</option><option value="else">Else</option>
      </select></label>}
    </div>}
    {deps.length > 1 && <label className="inline-check"><input type="checkbox" checked={merge}
      onChange={event => setMerge(event.target.checked)}/>Join after successful selected paths</label>}
    {type === 'http' && <label>Bearer credential<select value={credentialRef} onChange={event => setCredentialRef(event.target.value)}>
      <option value="">None</option>
      {credentialRef && !activeCredentials.some(row => row.id + ':' + row.version === credentialRef) &&
        <option value={credentialRef}>Saved version (unavailable)</option>}
      {activeCredentials.map(row => <option key={row.id} value={row.id + ':' + row.version}>{row.name} · v{row.version}</option>)}
    </select></label>}
    {type === 'workflow-inputs' ? <p className="muted">A root step that returns the run inputs. Edit the fields in Input definitions above.</p> :
      type==='select-fields' ? <label>Field names<input value={fields} onChange={event=>setFields(event.target.value)} required
      aria-describedby="field-names-help"/><small id="field-names-help">Enter exact top-level names separated by commas. Choose one dependency.</small></label> :
      <label>Action configuration (JSON)<textarea className="code-input" rows="4" value={config} onChange={e => setConfig(e.target.value)} /></label>}
    {availableInputs.length > 0 && <div className="input-reference"><p>Fields from the input reader</p>
      {availableInputs.filter(field => field.name).map((field, index) => <button key={index} className="button" type="button"
        onClick={() => setFields(current => [...new Set([...current.split(',').map(name=>name.trim()).filter(Boolean), field.name])].join(', '))}>
        Add {field.name}</button>)}</div>}
    <div className="flex flex-wrap gap-2"><button className="button" type="submit">Apply step</button>
      <button className="button" type="button" onClick={duplicate}>Duplicate step</button>
      <button className="button danger" type="button" onClick={remove}>Remove step</button></div>
    {error && <Notice error={error} />}
  </form>;
}

function Editor({ initial, api, session, navigate, id, actions, scheduler }) {
  const [workflow, setWorkflow] = useState(initial);
  const [selected, setSelected] = useState(initial.config.steps[0]?.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();
  const [notice, setNotice] = useState('');
  const [layoutTab,setLayoutTab] = useState('Canvas');
  const [draft,setDraft] = useState(null);
  const [snap,setSnap] = useState(false);
  const credentials = useData(api, '/credentials');
  const [focusMode,setFocusMode] = useState(false);
  const [action,setAction] = useState('log');
  const [revision,setRevision] = useState(0);
  const [schedulePreview,setSchedulePreview] = useState();
  const [saved,setSaved] = useState(initial);
  const [showHistory,setShowHistory] = useState(false);
  const [undo,setUndo] = useState([]);
  const [redo,setRedo] = useState([]);
  const [confirm, setConfirm] = useState(false);
  const [review, setReview] = useState(false);
  const [showInputs, setShowInputs] = useState(false);
  const [runPending, setRunPending] = useState(() => Boolean(id && sessionStorage.getItem('orqestra:run:' + session.user.id + ':' + id)));
  const steps = workflow.config.steps;
  const fields = Array.isArray(workflow.config.inputs) ? workflow.config.inputs : [];
  const reader = steps.find(node => node.type === 'workflow-inputs');
  const readerHasDependents = Boolean(reader && steps.some(node => node.depends_on?.includes(reader.id)));
  const inputFields = Array.isArray(saved.config.inputs) && saved.config.steps.some(node => node.type === 'workflow-inputs') ? saved.config.inputs : [];
  const step = steps.find(current => current.id === selected);
  const edit = (field, value) => setWorkflow(previous => ({ ...previous, [field]: value }));
  const positions = Array.isArray(workflow.config.editor_layout) ? workflow.config.editor_layout.filter(point=>
    point && typeof point.id==='string' && [point.x,point.y].every(value=>Number.isFinite(value) && Math.abs(value)<=50000)) : [];
  const applySteps = list => edit('config', { ...workflow.config, steps: list });
  const setSteps = list => {
    setUndo(stack=>[...stack.slice(-29),steps]);setRedo([]);applySteps(list);
  };
  function addInput() {
    if (fields.length >= 16 || (!reader && steps.length >= 100)) return;
    let next = 1;
    while (fields.some(field => field.name === 'input_' + next)) next++;
    const nodeIds = new Set(steps.map(node => node.id));
    let readerId = 'inputs';
    for (let index = 2; nodeIds.has(readerId); index++) readerId = 'inputs-' + index;
    const newSteps = reader ? steps : [{ id: readerId, type: 'workflow-inputs' }, ...steps];
    edit('config', { ...workflow.config, steps: newSteps, inputs: [...fields, { name: 'input_' + next, type: 'string' }] });
    if (!reader) {setSelected(readerId);setUndo([]);setRedo([]);}
  }
  function removeInput(index) {
    if (fields.length === 1) {
      if (readerHasDependents) return;
      const { inputs: _inputs, ...config } = workflow.config;
      const remaining = reader ? steps.filter(node=>node.id!==reader.id) : steps;
      edit('config', { ...config, steps: remaining });
      if (selected === reader?.id) setSelected(remaining[0]?.id);
      setUndo([]);setRedo([]);
    } else edit('config', { ...workflow.config, inputs: fields.filter((_, item)=>item!==index) });
  }
  const goBack = () => {
    if (!undo.length) return;
    setRedo([steps,...redo]);applySteps(undo.at(-1));setUndo(undo.slice(0,-1));setRevision(revision+1);
  };
  const goForward = () => {
    if (!redo.length) return;
    setUndo([...undo,steps]);applySteps(redo[0]);setRedo(redo.slice(1));setRevision(revision+1);
  };
  const dirty = draft !== null || JSON.stringify(workflow) !== JSON.stringify(saved);
  useEffect(()=>{
    const unload = event => { if(dirty) {event.preventDefault();event.returnValue='';} };
    const link = event => {
      const target=event.target.closest('a[href]');
      if (dirty && target && !event.ctrlKey && !event.metaKey && event.button === 0 &&
        target.getAttribute('href') !== location.hash && !window.confirm('Leave this workflow with unsaved changes?')) {
        event.preventDefault();
      }
    };
    addEventListener('beforeunload',unload);
    document.addEventListener('click',link,true);
    return ()=>{removeEventListener('beforeunload',unload);document.removeEventListener('click',link,true);};
  },[dirty]);
  let columns, graphError;
  try { columns = arrange(steps); } catch (failure) { graphError = failure; }

  function spec() {
    const { name, trigger_type, config, cron_expression, schedule_enabled } = workflow;
    const { editor_layout: points, ...definition } = config;
    const nodeIds = new Set(steps.map(node=>node.id));
    return { name, trigger_type, config: points ? { ...definition, editor_layout: positions.filter(point=>nodeIds.has(point.id)) } : definition,
      ...(trigger_type === 'cron' ? { cron_expression, schedule_enabled } : {}) };
  }

  async function interact(task) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setNotice('');
    try { await task(); } catch (failure) { setError(failure); } finally { setBusy(false); }
  }

  const save = () => interact(async () => {
    if (draft !== null) throw new Error('Apply or cancel the definition edits before saving.');
    arrange(steps);
    const result = await api(id ? '/workflows/' + id : '/workflows', {
      method: id ? 'PUT' : 'POST', data: spec(), revision: id ? saved.revision : undefined
    });
    if (!id) navigate('workflows/' + result.id);
    else {
      const savedWorkflow = { ...result, schedule_enabled: Boolean(result.next_run_at) };
      setWorkflow(savedWorkflow);setSaved(savedWorkflow);
      setReview(false);
      setNotice('Workflow saved.');
    }
  });

  const restore = number => interact(async () => {
    const result = await api('/workflows/' + id + '/revisions/' + number + '/restore', { method:'POST', revision:saved.revision });
    const restored = { ...result, schedule_enabled: Boolean(result.next_run_at) };
    setWorkflow(restored); setSaved(restored); setSelected(restored.config.steps[0]?.id);
    setUndo([]); setRedo([]); setRevision(value => value + 1); setReview(false);
    setNotice('Restored as revision #' + result.revision_number + '.');
  });

  function append(type, copy) {
    if(steps.length>=100)return;
    let index=steps.length+1;
    while(steps.some(current=>current.id==='step-'+index))index++;
    const newId='step-'+index;
    const defaults=type==='http'?{method:'GET',url:'https://example.com/',timeout:5000}:type==='log'?{message:''}:
      type==='select-fields'?{fields:['message']}:type==='rename-fields'?{mapping:[{from:'message',to:'summary'}]}:{};
    setSteps([...steps,{...defaults,...copy,id:newId,type}]);
    setSelected(newId);
  }
  const portable = { apiVersion:'orqestra/v1', kind:'Workflow', spec:spec() };
  const changes = id && review ? workflowChanges(saved, portable.spec) : [];
  const code = layoutTab==='JSON' ? JSON.stringify(portable,null,2) : stringify(portable);
  const applyDocument = () => interact(async ()=>{
    const {spec: definition} = await api('/workflows/validate-document',{
      method:'POST', data:{format:layoutTab.toLowerCase(),document:draft}
    });
    setWorkflow(current=>({ ...current, ...definition, cron_expression:definition.cron_expression,
      schedule_enabled:definition.schedule_enabled }));
    setSelected(definition.config.steps[0]?.id);
    setUndo([]);setRedo([]);setRevision(revision+1);setDraft(null);setLayoutTab('Canvas');
    setNotice('Definition validated and applied. Save the workflow to persist it.');
  });
  const run = inputs => interact(async () => {
    try {
      const receipt = await runWorkflow(session.user.id, id, api, sessionStorage, inputs);
      navigate('executions/' + receipt.execution_id);
    } finally {
      setRunPending(Boolean(sessionStorage.getItem('orqestra:run:' + session.user.id + ':' + id)));
    }
  });
  return <div className="editor-workspace" onKeyDown={event=>{
    if (event.key==='Escape'&&focusMode) setFocusMode(false);
    if (!/^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName) && (event.ctrlKey||event.metaKey) && event.key.toLowerCase()==='z'){
      event.preventDefault();if(event.shiftKey)goForward();else goBack();
    }
    if ((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();void save();}
  }}>
    <Heading title={id ? workflow.name || 'Edit workflow' : 'New workflow'} actions={<>
      {dirty&&<span className="status neutral">Unsaved changes</span>}
      {id && <button disabled={busy||dirty} className="button" aria-expanded={inputFields.length ? showInputs : undefined}
        onClick={() => inputFields.length ? setShowInputs(value => !value) : run()}>
        {runPending ? 'Retry run request' : 'Run saved workflow'}</button>}
      {id && <button className="button" aria-expanded={review} aria-controls={review ? 'workflow-change-review' : undefined}
        disabled={!dirty && !review} onClick={() => setReview(value => !value)}>{review ? 'Hide changes' : 'Review changes'}</button>}
      {id && <button className="button" aria-expanded={showHistory} aria-controls={showHistory ? 'workflow-history' : undefined}
        onClick={() => setShowHistory(value => !value)}>Revision history</button>}
      <button className="button primary" disabled={busy || Boolean(graphError)} onClick={save}>Save workflow</button>
    </>} />
    {busy && <Notice>Working…</Notice>}
    {error && <Notice error={error} />}
    {notice && <Notice>{notice}</Notice>}
    {showHistory && <RevisionHistory api={api} id={id} saved={saved} busy={busy} dirty={dirty} onRestore={restore}/>}
    {showInputs && inputFields.length > 0 && <section className="panel workflow-review" aria-labelledby="run-input-heading">
      <div className="workflow-review-intro"><h2 id="run-input-heading">Run inputs</h2>
        <p className="muted">Inputs are saved with this execution. Use non-secret values.</p>
        {runPending && <p>Supply the same values to retry the pending request.</p>}</div>
      <form className="grid gap-3 run-input-form" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const inputs = Object.fromEntries(inputFields.filter(field => data.get(field.name) !== '').map(field => {
          const value = data.get(field.name);
          return [field.name, field.type === 'integer' ? Number(value) : field.type === 'boolean' ? value === 'true' : value];
        }));
        void run(inputs);
      }}>
        {inputFields.map(field => <label key={field.name}>{field.name}{field.required && !Object.hasOwn(field, 'default') ? ' (required)' : ''}
          {field.type === 'boolean' ? <select name={field.name} required={field.required && !Object.hasOwn(field, 'default')}>
            <option value="">{Object.hasOwn(field, 'default') ? 'Default: ' + field.default : 'Choose a value'}</option>
            <option value="true">True</option><option value="false">False</option>
          </select> : <input name={field.name} type={field.type === 'integer' ? 'number' : 'text'} step="1" maxLength="1024"
            required={field.required && !Object.hasOwn(field, 'default')}
            aria-describedby={Object.hasOwn(field, 'default') ? 'input-default-' + field.name : undefined}/>}
          {field.description && <small className="muted">{field.description}</small>}
          {field.type !== 'boolean' && Object.hasOwn(field, 'default') &&
            <small className="muted" id={'input-default-' + field.name}>Default: {field.default}</small>}
        </label>)}
        <button className="button primary" disabled={busy || dirty}>Submit run</button>
      </form>
    </section>}
    {review && <section className="panel workflow-review" id="workflow-change-review" aria-labelledby="workflow-change-heading">
      <div className="workflow-review-intro"><h2 id="workflow-change-heading">Changes to this workflow</h2>
        <p className="muted">Compared with the definition you opened or last saved.</p>
        {draft !== null && <p>Apply the definition edits to include them in this preview.</p>}
        {error?.status === 412 && <p>Open the saved workflow in another tab to compare it with this draft.</p>}
      </div>
      {changes.length ? <ul className="workflow-change-list">{changes.map(({ kind, label, detail }) =>
        <li key={kind + ':' + label}><span className="change-kind" data-kind={kind}>{kind}</span>
          <span className="change-label">{label}{detail && <small>{detail}</small>}</span></li>)}</ul> :
        <p className="muted">No definition changes to review.</p>}
    </section>}
    <section className="panel editor-definition">
      <h2>Definition</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label>Workflow name<input maxLength="120" value={workflow.name} onChange={e => edit('name', e.target.value)} /></label>
        <label>Trigger<select value={workflow.trigger_type} onChange={e => edit('trigger_type', e.target.value)}>
          <option value="manual">Manual</option><option value="cron" disabled={fields.length > 0}>Cron</option>
          {workflow.trigger_type === 'webhook' && <option value="webhook">Webhook (legacy definition)</option>}
        </select></label>
      </div>
      {workflow.trigger_type === 'manual' && <InputAuthoring fields={fields}
        change={inputs => edit('config', { ...workflow.config, inputs })} add={addInput} remove={removeInput}
        canAdd={fields.length < 16 && (Boolean(reader) || steps.length < 100)} removeBlocked={readerHasDependents}/>}
      {workflow.trigger_type === 'cron' && <div className="mt-3 grid gap-3">
        <label>Cron expression<input value={workflow.cron_expression || ''} placeholder="0 9 * * 1-5" onChange={e => {
          setSchedulePreview(undefined);edit('cron_expression', e.target.value);
        }} /></label>
        <label className="inline-check"><input type="checkbox" checked={workflow.schedule_enabled ?? false}
          onChange={e => edit('schedule_enabled', e.target.checked)} />Enable this schedule</label>
        <p className="muted">Scheduler: {scheduler ?? 'operator status required'} · Next saved occurrence: {displayDate(workflow.next_run_at)} · Last run: {displayDate(workflow.last_run_at)}</p>
        {schedulePreview&&<p className="notice">Next occurrence if enabled: {displayDate(schedulePreview.next_at)} (shown in browser time)
          · Parser timezone: {schedulePreview.timezone}. For example, 0 9 * * 1-5 means weekdays at 09:00.</p>}
      </div>}
    </section>
    <section className={'panel mt-5 editor-graph'+(focusMode?' editor-focus':'')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>Workflow graph</h2>
        <div className="editor-toolbar"><button className="button" disabled={!undo.length} onClick={goBack}>Undo</button>
          <button className="button" disabled={!redo.length} onClick={goForward}>Redo</button>
          <input list="workflow-actions" aria-label="Search action palette" placeholder="Search actions" value={action} onChange={e=>setAction(e.target.value)}/>
          <datalist id="workflow-actions">{actions.map(kind=><option key={kind} value={kind}/>)}</datalist>
          <button className="button primary" disabled={steps.length >= 100 || !actions.includes(action)} onClick={()=>append(action)}>Add step</button></div>
      </div>
      <div className="public-tabs editor-tabs">{['Canvas','JSON','YAML'].map(name=><button key={name} aria-pressed={name===layoutTab}
        disabled={draft!==null && name!==layoutTab} onClick={()=>setLayoutTab(name)}>{name}</button>)}
        {layoutTab==='Canvas'&&<button type="button" aria-pressed={snap} onClick={()=>setSnap(!snap)}>Snap to grid</button>}
        {(layoutTab==='Canvas'||focusMode)&&<button type="button" aria-pressed={focusMode}
          onClick={()=>setFocusMode(!focusMode)}>{focusMode?'Exit focus mode':'Focus mode'}</button>}
      </div>
      {layoutTab==='Canvas' ? <div className="editor-grid"><div>
        {graphError&&<Notice error={graphError}/>}
        {columns?.length ? <Suspense fallback={<Notice>Loading graph…</Notice>}><Flow steps={steps} selected={selected} snap={snap}
          trigger={workflow.trigger_type} onSelect={setSelected} layoutPoints={positions}
          onLayoutChange={points=>setWorkflow(current=>({ ...current, config:{ ...current.config, editor_layout:points } }))}
          onConnect={(source,target)=>{try {setSteps(connectDependency(steps,source,target));setRevision(revision+1);setError(undefined);}
            catch(failure){setError(failure);}}}
          onDisconnect={(source,target)=>{setSteps(steps.map(node=>node.id===target?{...node,depends_on:node.depends_on.filter(dependency=>dependency!==source)}:node));setRevision(revision+1);}}
        /></Suspense>:<Notice>Add a step to draw the workflow.</Notice>}
        <div className="step-picker">{steps.map(candidate=><button key={candidate.id} type="button" data-node={candidate.id}
          aria-pressed={candidate.id===selected} className="button" onClick={()=>setSelected(candidate.id)}>{candidate.id} {candidate.type}</button>)}</div>
      </div><aside className="editor-inspector"><details open><summary>Step inspector</summary>
      {step && <StepForm key={step.id+':'+revision} step={step} steps={steps} actions={actions} inputs={fields}
        credentials={credentials.data?.credentials ?? []}
        update={changed => {
          const next = renameStep(steps, step.id, changed.id).map(candidate => candidate.id === changed.id ? changed : candidate);
          arrange(next);
          setSteps(next);
          setSelected(changed.id);
        }}
        duplicate={()=>append(step.type,step)}
        remove={() => { setSteps(deleteStep(steps, step.id)); setSelected(steps.find(candidate => candidate.id !== step.id)?.id); }}
      />}
      </details></aside></div>:draft===null ? <><Code title={'Workflow '+layoutTab} value={code}/>
        <button className="button mt-2" onClick={()=>setDraft(code)}>Edit definition</button></> :
        <div className="grid gap-3"><label>{layoutTab} workflow definition<textarea value={draft} spellCheck={false}
          className="code-input" rows="15" onChange={event=>setDraft(event.target.value)}/></label>
          <div className="flex gap-2"><button className="button primary" disabled={busy} onClick={applyDocument}>Validate and apply</button>
          <button className="button" disabled={busy} onClick={()=>setDraft(null)}>Cancel definition edits</button></div>
          {error && <Notice error={error}/>}</div>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="button" disabled={busy} onClick={() => interact(async () => {
          const result = await api('/workflows/validate', { method: 'POST', data: spec() });
          setSchedulePreview(result.schedule_preview);
          setNotice('The workflow definition passed validation.');
        })}>Validate workflow</button>
        {id && ['json', 'yaml'].map(format => <button className="button" disabled={busy} key={format}
          onClick={() => interact(async () => downloadFile(
            await api('/workflows/' + id + '/export?format=' + format, { raw: true }), 'workflow-' + id + '.' + format,
            format === 'json' ? 'application/json' : 'application/yaml'))}>Export {format.toUpperCase()}</button>)}
        {id && <a className="button" href={'#executions?workflow_id=' + id}>Execution history</a>}
        {id && <button disabled={busy} className="button" onClick={()=>interact(async()=>{
          const from=spec();
          const copy=await api('/workflows',{method:'POST',data:{...from,name:from.name.slice(0,111)+' copy',
            ...(from.trigger_type==='cron'?{schedule_enabled:false}:{})}});
          navigate('workflows/'+copy.id);
        })}>Duplicate workflow</button>}
      </div>
    </section>
    {id && initial.trigger_type === 'manual' && <WebhookSettings api={api} workflowId={id}/>}
    {id && <section className="panel mt-5">
      {confirm ? <div className="flex flex-wrap items-center gap-2">
        <p className="muted">Deletion also removes this workflow’s execution history.</p>
        <button className="button danger" disabled={busy} onClick={() => interact(async () => {
          await api('/workflows/' + id, { method: 'DELETE' });
          navigate('workflows');
        })}>Confirm deletion</button>
        <button className="button" onClick={() => setConfirm(false)}>Cancel</button>
      </div> : <button className="button danger" onClick={() => setConfirm(true)}>Delete workflow</button>}
    </section>}
  </div>;
}

export function WorkflowEditor({ id, api, session, navigate, scheduler, templateId }) {
  const state = useData(api, id ? '/workflows/' + id : null);
  const types = useData(api, '/workflows/actions');
  const template = templateById(templateId);
  return <Data state={types}>{result =>
    id ? <Data state={state}>{workflow => <Editor key={id} initial={{ ...workflow, schedule_enabled: Boolean(workflow.next_run_at) }}
      api={api} session={session} navigate={navigate} id={id} actions={result.actions} scheduler={scheduler} />}</Data> :
      <Editor key={templateId || 'new'} initial={template ? workflowDocument(template).spec : { ...empty, schedule_enabled: false }} api={api} session={session} navigate={navigate}
        actions={result.actions} scheduler={scheduler} />
  }</Data>;
}
