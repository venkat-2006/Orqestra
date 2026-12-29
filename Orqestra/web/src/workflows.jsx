import { useLayoutEffect, useRef, useState } from 'react';
import { arrange, deleteStep, renameStep } from './graph.mjs';
import { Data, Heading, Notice, Status, displayDate, downloadFile, useData } from './components.jsx';
import { runWorkflow } from './client.mjs';

const empty = { name: '', trigger_type: 'manual', config: { steps: [{ id: 'log', type: 'log', message: '' }] } };

export function Workflows({ api, navigate }) {
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();
  const [file, setFile] = useState();
  const state = useData(api, '/workflows', refresh);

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
      <Data state={state}>{rows => rows.length ? <div className="table-wrap"><table>
        <thead><tr><th>Workflow</th><th>Trigger</th><th>Steps</th><th>Next occurrence</th></tr></thead>
        <tbody>{rows.map(workflow => <tr key={workflow.id}>
          <td><a href={'#workflows/' + workflow.id}>{workflow.name}</a></td>
          <td><Status value={workflow.trigger_type === 'cron' && !workflow.next_run_at ? 'paused' : workflow.trigger_type} /></td>
          <td>{workflow.config?.steps?.length ?? '—'}</td><td>{displayDate(workflow.next_run_at)}</td>
        </tr>)}</tbody>
      </table></div> : <Notice>Create a workflow or import a JSON or YAML document to get started.</Notice>}</Data>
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

function Graph({ columns, selected, onSelect }) {
  const region = useRef(null);
  const canvas = useRef(null);
  useLayoutEffect(() => {
    const container = region.current;
    function draw() {
      const sheet = canvas.current;
      const boxes = new Map(Array.from(container.querySelectorAll('[data-node]'), el => [el.dataset.node, el.getBoundingClientRect()]));
      const edge = container.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      sheet.width = Math.max(1, Math.round(edge.width * scale));
      sheet.height = Math.max(1, Math.round(edge.height * scale));
      const ctx = sheet.getContext('2d');
      ctx.scale(scale, scale);
      ctx.strokeStyle = '#638886';
      ctx.lineWidth = 1.5;
      for (const step of columns.flat()) {
        const end = boxes.get(step.id);
        for (const id of step.depends_on || []) {
          const start = boxes.get(id);
          const x1 = start.right - edge.left, y1 = start.top + start.height / 2 - edge.top;
          const x2 = end.left - edge.left, y2 = end.top + end.height / 2 - edge.top;
          const middle = (x1 + x2) / 2;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.bezierCurveTo(middle, y1, middle, y2, x2, y2);
          ctx.moveTo(x2 - 6, y2 - 4);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x2 - 6, y2 + 4);
          ctx.stroke();
        }
      }
    }
    const observer = new ResizeObserver(draw);
    observer.observe(container);
    draw();
    return () => observer.disconnect();
  }, [columns]);
  return <div className="graph-scroll">
    <div className="graph-layout" ref={region}>
      <canvas ref={canvas} className="graph-lines" aria-hidden="true" />
      {columns.map((column, index) => <div className="graph-column" key={index}>
        {column.map(step => <button type="button" data-node={step.id} aria-pressed={selected === step.id}
          className="graph-node" key={step.id} onClick={() => onSelect(step.id)}>
          <span>{step.id}</span><small>{step.type}</small>
        </button>)}
      </div>)}
    </div>
  </div>;
}

function StepForm({ step, steps, actions, update, remove }) {
  const { id: _id, type: _type, depends_on: _depends, ...settings } = step;
  const [id, setId] = useState(step.id);
  const [type, setType] = useState(step.type);
  const [deps, setDeps] = useState(step.depends_on || []);
  const [config, setConfig] = useState(JSON.stringify(settings, null, 2));
  const [error, setError] = useState();
  function apply(event) {
    event.preventDefault();
    try {
      const value = JSON.parse(config);
      if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Action configuration must be a JSON object.');
      update({ ...value, id, type, depends_on: deps });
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
    <fieldset><legend>Depends on</legend>
      {steps.length === 1 ? <p className="muted">No other steps.</p> : <div className="flex flex-wrap gap-3">
        {steps.filter(candidate => candidate.id !== step.id).map(candidate =>
          <label className="inline-check" key={candidate.id}>
            <input type="checkbox" checked={deps.includes(candidate.id)}
              onChange={e => setDeps(e.target.checked ? [...deps, candidate.id] : deps.filter(dep => dep !== candidate.id))} />
            {candidate.id}
          </label>)}
      </div>}
    </fieldset>
    <label>Action configuration (JSON)<textarea className="code-input" rows="4" value={config} onChange={e => setConfig(e.target.value)} /></label>
    <div className="flex flex-wrap gap-2"><button className="button" type="submit">Apply step</button>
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
  const [confirm, setConfirm] = useState(false);
  const [runPending, setRunPending] = useState(() => Boolean(id && sessionStorage.getItem('orqestra:run:' + session.user.id + ':' + id)));
  const steps = workflow.config.steps;
  const step = steps.find(current => current.id === selected);
  const edit = (field, value) => setWorkflow(previous => ({ ...previous, [field]: value }));
  const setSteps = list => edit('config', { ...workflow.config, steps: list });
  let columns, graphError;
  try { columns = arrange(steps); } catch (failure) { graphError = failure; }

  function spec() {
    const { name, trigger_type, config, cron_expression, schedule_enabled } = workflow;
    return { name, trigger_type, config,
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
    arrange(steps);
    const result = await api(id ? '/workflows/' + id : '/workflows', { method: id ? 'PUT' : 'POST', data: spec() });
    if (!id) navigate('workflows/' + result.id);
    else {
      setWorkflow({ ...result, schedule_enabled: Boolean(result.next_run_at) });
      setNotice('Workflow saved.');
    }
  });

  return <>
    <Heading title={id ? workflow.name || 'Edit workflow' : 'New workflow'} actions={<>
      {id && <button disabled={busy} className="button" onClick={() => interact(async () => {
        try {
          const receipt = await runWorkflow(session.user.id, id, api);
          navigate('executions/' + receipt.execution_id);
        } finally {
          setRunPending(Boolean(sessionStorage.getItem('orqestra:run:' + session.user.id + ':' + id)));
        }
      })}>{runPending ? 'Retry run request' : 'Run saved workflow'}</button>}
      <button className="button primary" disabled={busy || Boolean(graphError)} onClick={save}>Save workflow</button>
    </>} />
    {busy && <Notice>Working…</Notice>}
    {error && <Notice error={error} />}
    {notice && <Notice>{notice}</Notice>}
    <section className="panel">
      <h2>Definition</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label>Workflow name<input maxLength="120" value={workflow.name} onChange={e => edit('name', e.target.value)} /></label>
        <label>Trigger<select value={workflow.trigger_type} onChange={e => edit('trigger_type', e.target.value)}>
          <option value="manual">Manual</option><option value="cron">Cron</option>
          {workflow.trigger_type === 'webhook' && <option value="webhook">Webhook (legacy definition)</option>}
        </select></label>
      </div>
      {workflow.trigger_type === 'cron' && <div className="mt-3 grid gap-3">
        <label>Cron expression<input value={workflow.cron_expression || ''} placeholder="0 9 * * 1-5" onChange={e => edit('cron_expression', e.target.value)} /></label>
        <label className="inline-check"><input type="checkbox" checked={workflow.schedule_enabled ?? false}
          onChange={e => edit('schedule_enabled', e.target.checked)} />Enable this schedule</label>
        <p className="muted">Scheduler: {scheduler ?? 'operator status required'} · Next saved occurrence: {displayDate(workflow.next_run_at)} · Last run: {displayDate(workflow.last_run_at)}</p>
      </div>}
    </section>
    <section className="panel mt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>Workflow graph</h2>
        <button className="button" disabled={steps.length >= 100} onClick={() => {
          let index = steps.length + 1;
          while (steps.some(current => current.id === 'step-' + index)) index++;
          const newId = 'step-' + index;
          setSteps([...steps, { id: newId, type: 'log', message: '' }]);
          setSelected(newId);
        }}>Add step</button>
      </div>
      {graphError && <Notice error={graphError} />}
      {columns?.length ? <Graph columns={columns} selected={selected} onSelect={setSelected} /> :
        <Notice>Add a step to draw the workflow.</Notice>}
      {graphError && <label>Choose a step to fix<select value={selected ?? ''} onChange={e => setSelected(e.target.value)}>
        {steps.map((candidate, index) => <option key={index}>{candidate.id}</option>)}
      </select></label>}
      {step && <StepForm key={step.id} step={step} steps={steps} actions={actions}
        update={changed => {
          const next = renameStep(steps, step.id, changed.id).map(candidate => candidate.id === changed.id ? changed : candidate);
          arrange(next);
          setSteps(next);
          setSelected(changed.id);
        }}
        remove={() => { setSteps(deleteStep(steps, step.id)); setSelected(steps.find(candidate => candidate.id !== step.id)?.id); }}
      />}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="button" disabled={busy} onClick={() => interact(async () => {
          await api('/workflows/validate', { method: 'POST', data: spec() });
          setNotice('The workflow definition passed validation.');
        })}>Validate workflow</button>
        {id && ['json', 'yaml'].map(format => <button className="button" disabled={busy} key={format}
          onClick={() => interact(async () => downloadFile(
            await api('/workflows/' + id + '/export?format=' + format, { raw: true }), 'workflow-' + id + '.' + format,
            format === 'json' ? 'application/json' : 'application/yaml'))}>Export {format.toUpperCase()}</button>)}
        {id && <a className="button" href={'#executions?workflow_id=' + id}>Execution history</a>}
      </div>
    </section>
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
  </>;
}

export function WorkflowEditor({ id, api, session, navigate, scheduler }) {
  const state = useData(api, id ? '/workflows/' + id : null);
  const types = useData(api, '/workflows/actions');
  return <Data state={types}>{result =>
    id ? <Data state={state}>{workflow => <Editor key={id} initial={{ ...workflow, schedule_enabled: Boolean(workflow.next_run_at) }}
      api={api} session={session} navigate={navigate} id={id} actions={result.actions} scheduler={scheduler} />}</Data> :
      <Editor initial={{ ...empty, schedule_enabled: false }} api={api} session={session} navigate={navigate}
        actions={result.actions} scheduler={scheduler} />
  }</Data>;
}
