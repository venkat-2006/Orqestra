import { lazy, Suspense, useEffect, useState } from 'react';
import { Activity, ArrowUpRight, CheckCircle2, GitMerge, ListChecks, XCircle } from 'lucide-react';
import { Data, Heading, Notice, Status, displayDate, downloadFile, useData } from './components.jsx';
import { OutputEvidence } from './evidence.jsx';
import { arrange } from './graph.mjs';

const statisticLabels = {
  workflows: ['Workflows', GitMerge], executions: ['Executions', ListChecks], succeeded: ['Succeeded',CheckCircle2],
  failed: ['Failed',XCircle], running: ['Running',Activity], queued: ['Pending or queued',ListChecks]
};
const Flow = lazy(() => import('./flow'));

function Trends({ totals }) {
  const end = Date.parse(totals.as_of_day + 'T00:00:00Z');
  if (!Number.isFinite(end) || !Array.isArray(totals.daily)) return <Notice>Execution trend data is unavailable.</Notice>;
  const actual = Object.fromEntries(totals.daily.map(item => [item.day.slice(0,10),item]));
  const available = Object.keys(actual).length > 0;
  const days = Array.from({length:7},(_,index)=>{
    const date = new Date(end - (6 - index)*86400000);
    const saved = actual[date.toISOString().slice(0,10)];
    return { date, total:saved?.total ?? 0, succeeded:saved?.succeeded ?? 0, failed:saved?.failed ?? 0,
      retried:saved?.retried ?? 0, mean:saved?.mean_duration_ms };
  });
  const max = Math.max(1,...days.map(day=>day.total));
  const completed = totals.succeeded+totals.failed;
  return <div className="panel trend-panel"><div className="overview-panel-head">
    <div><h2>Execution activity</h2><p className="muted">Runs started over the last seven calendar days</p></div>
    <span className="trend-key"><span><i/> Succeeded</span><span><i className="failed"/> Failed</span><span><i className="other"/> Other</span></span></div>
    {available?<div className="trend" role="img" aria-label={days.map(day=>day.date.toISOString().slice(0,10)+
      ': '+day.total+' total, '+day.succeeded+' succeeded, '+day.failed+' failed, '+day.retried+' retried, mean duration '+duration(day.mean)).join('; ')}>
      {days.map(day=><div className="trend-column" key={day.date.toISOString()} aria-hidden="true">
        <div className="trend-rail"><div className="trend-bar" style={{height:(day.total/max*100)+'%'}}>
          <i style={{height:(day.total ? day.succeeded/day.total*100 : 0)+'%'}}/>
          <i className="failed" style={{height:(day.total ? day.failed/day.total*100 : 0)+'%'}}/></div></div>
        <small className="trend-value">{day.total}</small><small>{day.date.toLocaleDateString(undefined,{weekday:'short',timeZone:'UTC'})}</small>
      </div>)}</div>:<Notice>No runs started in the last seven calendar days.</Notice>}
    <div className="trend-summary"><strong>{completed ? (totals.succeeded/completed*100).toFixed(1)+'%' : '—'}</strong>
      <span className="muted">All-time success rate · {days.reduce((sum,day)=>sum+day.retried,0)} runs retried in seven days</span></div>
  </div>;
}

export function Overview({ api, publicApi }) {
  const summary = useData(api, '/executions/overview');
  const recent = useData(api, '/executions?limit=8');
  const readiness = useData(publicApi, '/ready');
  const usage = useData(api, '/executions/usage');
  return <>
    <Heading title="Overview" actions={<a className="button primary" href="#workflows/new">New workflow</a>}>Execution activity and workspace health.</Heading>
    <Data state={summary}>{totals => <>{totals.workflows===0&&<section className="panel start-workflow">
      <div><h2>Run your first workflow</h2><p className="muted">Explore the parallel example or load a template. Write a log, connect a dependent step, and inspect both checkpoints.</p></div>
      <div className="start-actions"><a className="button" href="/playground/?workflow=parallel">Try a simulation</a>
        <a className="button primary" href="#workflows/new?template=hello">Use the log template</a></div>
    </section>}<div className="metrics-grid">
      {Object.entries(statisticLabels).map(([key, [label,Icon]]) => <div className="metric panel" data-metric={key} key={key}>
        <span>{label}<Icon size={16} aria-hidden="true"/></span><strong>{typeof totals[key] === 'number' ? totals[key].toLocaleString() : '—'}</strong>
      </div>)}
    </div></>}</Data>
    <div className="overview-insights">
      <div className="overview-activity">
        {summary.data && <Trends totals={summary.data}/>}
        <section className="panel">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2>Recent executions</h2><a href="#executions">All executions</a>
          </div>
          <Data state={recent}>{page => <ExecutionTable rows={page.executions} />}</Data>
        </section>
      </div>
      <section className="panel system-panel"><h2>System health</h2>
        <Data state={readiness}>{value=><div>{Object.entries(value.dependencies ?? {}).map(([name,ready])=>
          <div className="service" key={name}><span>{name}</span><Status value={ready?'ready':'unavailable'}/></div>)}</div>}</Data>
        <h2>Quick actions</h2><a href="#workflows">Manage workflows <ArrowUpRight size={14}/></a>
        <a href="#templates">Use a workflow template <ArrowUpRight size={14}/></a>
        <a href="#executions?status=failed">Review failed executions <ArrowUpRight size={14}/></a>
        <Data state={usage}>{value => <p className="muted">{value.limit === null ? 'Daily execution quota is off.' :
          value.accepted + ' of ' + value.limit + ' runs admitted today.'}</p>}</Data>
        <a href="#operations">Open operations <ArrowUpRight size={14}/></a></section>
    </div>
  </>;
}

function duration(milliseconds) {
  if (milliseconds===null || milliseconds===undefined || milliseconds==='') return '—';
  const value = Number(milliseconds);
  if (!Number.isFinite(value) || value<0) return '—';
  if (value < 1000) return Math.round(value) + ' ms';
  if (value < 60000) return (value/1000).toFixed(1) + ' s';
  return Math.floor(value/60000) + ' min ' + Math.floor(value/1000%60) + ' s';
}

function stepRange(step) {
  const start = Date.parse(step.started_at);
  const end = Date.parse(step.finished_at);
  return Number.isFinite(start) && Number.isFinite(end) && end>=start ? {start,end} : null;
}

function durationOf(run) {
  if (run.duration_ms!=null) return duration(run.duration_ms);
  const range = stepRange(run);
  return duration(range ? range.end-range.start : null);
}

function StepWaterfall({ steps, onSelect }) {
  const recorded = steps.flatMap(step=>{
    const range = stepRange(step);
    return range ? [{...range,id:step.id,stepId:step.step_id,status:step.status}] : [];
  });
  if (!recorded.length) return null;
  const start = Math.min(...recorded.map(step=>step.start));
  const elapsed = Math.max(...recorded.map(step=>step.end))-start;
  const span = Math.max(1,elapsed);
  return <div className="step-waterfall" role="region" aria-label="Recorded step timing">
    <div className="waterfall-scale"><span>First recorded step</span><span>{duration(elapsed)}</span></div>
    <ol>{recorded.map(step=><li key={step.id}>
      <button type="button" className="waterfall-step" onClick={()=>onSelect(step.stepId,step.id)}
        aria-label={step.stepId+', '+step.status+', started '+duration(step.start-start)+' after the first step, duration '+duration(step.end-step.start)}>
        <span>{step.stepId}</span><span className="waterfall-track" aria-hidden="true"><i data-status={step.status}
          style={{insetInlineStart:(step.start-start)/span*100+'%',width:(step.end-step.start)/span*100+'%'}}/></span>
        <span>{duration(step.end-step.start)}</span>
      </button>
    </li>)}</ol>
  </div>;
}

function ExecutionTable({ rows }) {
  if (!rows.length) return <Notice>No executions found.</Notice>;
  return <div className="table-wrap"><table>
    <thead><tr><th>Execution</th><th>Workflow</th><th>Status</th><th>Trigger</th><th>Attempts</th><th>Started</th><th>Duration</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <td><a href={'#executions/' + row.id}>#{row.id}</a></td>
      <td><a className="table-link" href={'#workflows/' + row.workflow_id}>{row.workflow_name}</a></td>
      <td><Status value={row.status} />{row.moved_to_dlq && <span className="status bad ml-2">DLQ</span>}</td>
      <td>{row.trigger_type || '—'}</td><td>{row.attempts_started ?? '—'}</td><td>{displayDate(row.started_at)}</td>
      <td>{durationOf(row)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function ExecutionHistory({ api, workflow, initialStatus }) {
  const [pages, setPages] = useState([null]);
  const [filters,setFilters] = useState({ status: initialStatus });
  const before = pages.at(-1);
  const query = new URLSearchParams();
  if (workflow) query.set('workflow_id', workflow);
  if (before) query.set('before', before);
  for (const [key,value] of Object.entries(filters)) if (value) query.set(key,value);
  const state = useData(api, '/executions?' + query);
  return <>
    <Heading title="Executions" actions={workflow && <a className="button" href="#executions">Clear workflow filter</a>}>
      {workflow && 'Runs for workflow #' + workflow}
    </Heading>
    <section className="panel">
      <form className="workspace-filters execution-filters" onSubmit={event=>{
        event.preventDefault();setPages([null]);setFilters(Object.fromEntries(new FormData(event.currentTarget)));
      }}><input name="q" placeholder="Workflow name or execution ID" aria-label="Search executions" maxLength="80"/>
        <select name="status" aria-label="Execution status" defaultValue={initialStatus}><option value="">All statuses</option>
          {['pending','queued','running','success','failed'].map(status=><option key={status}>{status}</option>)}</select>
        <label>From<input type="date" name="from"/></label><label>Through<input type="date" name="to"/></label>
        <button className="button primary" type="submit">Apply filters</button>
        <button className="button" type="button" onClick={event=>{const form=event.currentTarget.form;form.reset();form.elements.status.value='';setPages([null]);setFilters({});}}>Clear filters</button></form>
      <Data state={state}>{page => <>
        <ExecutionTable rows={page.executions} />
        <div className="mt-4 flex gap-2">
          {pages.length > 1 && <button className="button" onClick={() => setPages(pages.slice(0, -1))}>Newer executions</button>}
          {page.next_before && <button className="button" onClick={() => setPages([...pages, page.next_before])}>Older executions</button>}
        </div>
      </>}</Data>
    </section>
  </>;
}

export function ExecutionDetails({ api, id }) {
  const [refresh, setRefresh] = useState(0);
  const state = useData(api, '/executions/' + id, refresh);
  const status = state.data?.execution.status;
  const retry = Number(state.error?.retryAfter);
  const [selected,setSelected] = useState();
  const [expanded,setExpanded] = useState([]);
  useEffect(()=>{
    if (refresh >= 60 || ['success','failed'].includes(status) ||
      (state.error && ![429,503].includes(state.error.status) && !(state.error instanceof TypeError))) return;
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      if (!document.hidden && (status || state.error)) {
        const wait = Number.isFinite(retry) && retry > 0 ? Math.max(5000,retry*1000) : state.error ? 10000 : 5000;
        timer=setTimeout(()=>setRefresh(value=>value+1),wait);
      }
    };
    schedule(); document.addEventListener('visibilitychange',schedule);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);};
  },[status,state.error,retry,refresh]);
  function inspect(stepId, rowId) {
    setSelected(stepId);
    const record = rowId ?? state.data?.steps.find(step=>step.step_id===stepId)?.id;
    const row = document.getElementById('execution-step-' + record);
    if (row) {
      row.open = true;
      row.querySelector('summary')?.focus({preventScroll:true});
      row.scrollIntoView({block:'nearest'});
    }
  }
  return <>
    <Heading title={'Execution #' + id} actions={<button className="button" onClick={() => setRefresh(refresh + 1)}>Refresh</button>} />
    <Data state={state}>{({ execution, steps, snapshot }) => <>
      <section className="panel">
        <div className="settings-row"><h2>Run details</h2>
          <button className="button" onClick={() => downloadFile(JSON.stringify(diagnosticRecord(execution, steps), null, 2),
            'execution-' + execution.id + '-diagnostics.json', 'application/json')}>Export diagnostic summary</button></div>
        <dl className="details-grid mt-4">
          <div><dt>Status</dt><dd><Status value={execution.status} /></dd></div>
          <div><dt>Trigger</dt><dd>{execution.trigger_type || 'Unknown'}</dd></div>
          <div><dt>Workflow</dt><dd><a href={'#workflows/' + execution.workflow_id}>#{execution.workflow_id}</a></dd></div>
          {execution.workflow_revision_number && <div><dt>Workflow revision</dt><dd>#{execution.workflow_revision_number}</dd></div>}
          <div><dt>Worker attempts</dt><dd>{execution.attempts_started ?? '—'}</dd></div>
          <div><dt>Duration</dt><dd>{durationOf(execution)}</dd></div>
          <div><dt>Started</dt><dd>{displayDate(execution.started_at)}</dd></div>
          <div><dt>Finished</dt><dd>{displayDate(execution.finished_at)}</dd></div>
          <div><dt>DLQ</dt><dd>{execution.moved_to_dlq ? 'Moved to DLQ' : 'No'}</dd></div>
          {execution.failure_code && <div><dt>Failure category</dt><dd>{execution.failure_code}</dd></div>}
        </dl>
        {execution.final_failure_reason && <p className="notice">{execution.final_failure_reason}</p>}
      </section>
      {snapshot?.length>0&&<section className="panel mt-5"><h2>Original execution graph</h2>
        {validGraph(snapshot)?<Suspense fallback={<Notice>Loading graph…</Notice>}><Flow compact editable={false}
          steps={snapshot} selected={selected} trigger={execution.trigger_type || 'manual'}
          states={Object.fromEntries(steps.map(step=>[step.step_id,step.status]))} onSelect={inspect}/></Suspense>:
          <Notice>The stored graph cannot be laid out. Step evidence is available below.</Notice>}</section>}
      <section className="panel mt-5">
        <h2>Step timeline</h2>
        {steps.length>0 && <p className="muted">Open a checkpoint to inspect its timing, retry count and recorded output.</p>}
        <StepWaterfall steps={steps} onSelect={inspect}/>
        {steps.length === 0 && <Notice>No step results have been recorded.</Notice>}
        {steps.map(step => <details className="step-result" key={step.id} id={'execution-step-'+step.id}
          onToggle={event=>{
            const open=event.currentTarget.open;
            setExpanded(previous=>open ? [...new Set([...previous,step.id])] : previous.filter(id=>id!==step.id));
          }}>
          <summary><strong>{step.step_id}</strong><span className="muted">{step.step_type}</span><Status value={step.status} />
            <span className="muted">Retries {step.retry_count ?? 0}</span></summary>
          {step.step_type === 'branch' && ['then','else'].includes(step.output?.selected) &&
            <p className="muted">Selected path: {step.output.selected}</p>}
          {step.error_message && <p className="notice">{step.error_message}</p>}
          <p className="muted">Started {displayDate(step.started_at)} · Finished {displayDate(step.finished_at)} · {durationOf(step)}</p>
          {step.output === null ? <p className="muted mt-2">No output recorded.</p> :
            expanded.includes(step.id)&&<OutputEvidence value={step.output}/>}
        </details>)}
      </section>
    </>}</Data>
  </>;
}

function validGraph(snapshot) {
  try { arrange(snapshot); return true; } catch { return false; }
}

function diagnosticRecord(execution, steps) {
  const { id, workflow_id, workflow_revision_number, status, failure_code, trigger_type, started_at,
    finished_at, duration_ms, attempts_started } = execution;
  return { id, workflow_id, workflow_revision_number, status, failure_code, trigger_type, started_at,
    finished_at, duration_ms, attempts_started, steps: steps.map(step => ({
      type: step.step_type, status: step.status, retry_count: step.retry_count,
      started_at: step.started_at, finished_at: step.finished_at,
      ...(step.step_type === 'branch' && ['then','else'].includes(step.output?.selected) && { branch: step.output.selected }),
      ...(step.status === 'skipped' && step.output?.reason === 'branch_not_selected' && { skip_reason: 'branch_not_selected' })
    })) };
}
