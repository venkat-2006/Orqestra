import { sitePath } from './site-path.mjs';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CircleDot, Clock3, Download, Link2, Pause, Play, RotateCcw, StepForward, Terminal } from 'lucide-react';
import { catalog, templateById, workflowDocument } from './catalog.mjs';
import { simulationPlan, simulatedRequest } from './simulation.mjs';
import Flow from './flow';
import { Code } from './identity';
import PlaygroundSelect from './playground-select';

type Entry = { id:string; time:number; state:string; message:string; output?:unknown };
type Receipt = ReturnType<typeof simulatedRequest>;
const speeds = [0.5,1,2,4];
const scenarios = ['success','transient','permanent'];
const scenarioOptions = [
  {value:'success',label:'Success',detail:'All steps complete'},
  {value:'transient',label:'Transient failure',detail:'Retry after a temporary error'},
  {value:'permanent',label:'Permanent failure',detail:'Block dependent steps'}
];
const workflowOptions = catalog.map(item => ({value:item.id,label:item.name,detail:item.category}));
const SimulationGraph = memo(Flow);
export default function Playground() {
  const [id,setId] = useState(() => new URLSearchParams(location.search).get('workflow') ?? 'parallel');
  const template = templateById(id) || catalog[0];
  const [scenario,setScenario] = useState(() => {
    const requested = new URLSearchParams(location.search).get('scenario');
    return requested && scenarios.includes(requested) ? requested : template.scenario || 'success';
  });
  const [speed,setSpeed] = useState(1);
  const [clock,setClock] = useState(0);
  const [running,setRunning] = useState(false);
  const [selection,setSelection] = useState(template.steps[0].id);
  const [tab,setTab] = useState('Timeline');
  const [epoch,setEpoch] = useState(0);
  const [activity,setActivity] = useState<Receipt[]>([]);
  const [shareStatus,setShareStatus] = useState('');
  const receipts = useRef(new Map());
  const plan = useMemo(() => simulationPlan(template.steps, scenario, template.demoInputs),[template,scenario]);
  const end = plan.at(-1)?.time ?? 0;
  const elapsed = Math.min(clock,end);
  const finished = elapsed >= end;
  const nextEvent = plan.findIndex(event => event.time > elapsed);
  const visibleCount = nextEvent === -1 ? plan.length : nextEvent;
  const visible: Entry[] = useMemo(() => plan.slice(0, visibleCount), [plan,visibleCount]);
  const nodes: Record<string,Entry> = useMemo(() => Object.fromEntries(visible.map(event => [event.id,event])), [visible]);
  const states = useMemo(() => Object.fromEntries(Object.entries(nodes).map(([key,value])=>[key,value.state])), [nodes]);
  useEffect(() => {
    if (!running || finished) return;
    let previous = performance.now();
    const interval = setInterval(() => {
      const now = performance.now();
      if (!document.hidden) setClock(value => Math.min(end,value + Math.min(now-previous,120)*speed));
      previous = now;
    },45);
    return () => clearInterval(interval);
  },[running,end,speed,finished]);
  const reset = () => { setRunning(false); setClock(0); setActivity([]); receipts.current.clear(); };
  const advance = () => {
    setRunning(false);
    setClock(plan.find(event=>event.time > elapsed)?.time ?? end);
  };
  const inspect = template.steps.find(step => step.id === selection) || template.steps[0];
  const state = nodes[inspect.id];
  const nextAttempt = state?.state === 'retrying' ? plan.find(event=>event.id===inspect.id&&event.time>elapsed&&event.state==='running') : undefined;
  const label = elapsed === 0 ? 'Ready' : elapsed >= end
    ? plan.some(event => event.state === 'failed') ? 'Failed' : 'Succeeded' : running ? 'Running' : 'Paused';
  function send(conflict: boolean) {
    const receipt = simulatedRequest(receipts.current,'sample-request',conflict ? 'another-workflow' : template.id);
    setActivity(entries => [...entries.slice(-9),receipt]);
    if (receipt.status === 202 && !receipt.reused) { setClock(0); setRunning(true); }
  }
  async function share() {
    const url = new URL(sitePath('/playground/'),location.origin);
    url.search = new URLSearchParams({workflow:template.id,scenario}).toString();
    try { await navigator.clipboard.writeText(url.href);setShareStatus('Scenario link copied.'); }
    catch { setShareStatus(url.href); }
  }
  const download = () => {
    const href = URL.createObjectURL(new Blob([JSON.stringify(workflowDocument(template),null,2)],{type:'application/json'}));
    const link = document.createElement('a');
    link.href = href; link.download = template.id + '.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(href),1000);
  };
  return <div className="wrap public-page">
    <header className="page-intro"><span className="eyebrow">Interactive demo</span><h1>Workflow playground.</h1>
      <p>Pick a scenario, then run it or step through one event at a time. The simulation runs in your browser and makes no execution requests.</p></header>
    <section className="panel-public lab">
      <div className="lab-controls">
        <div className="lab-fields">
          <PlaygroundSelect label="Workflow" value={template.id} options={workflowOptions} onChange={value => {
            const next = templateById(value);
            if (!next) return;
            setId(next.id);setScenario(next.scenario || 'success');setSelection(next.steps[0].id);setEpoch(value => value+1);reset();
          }}/>
          <PlaygroundSelect label="Scenario" value={scenario} options={scenarioOptions} onChange={value => { setScenario(value);reset(); }}/>
          <div className="lab-speed"><span className="lab-field-label" id="lab-speed-label">Execution speed</span>
            <div className="lab-speed-options" role="group" aria-labelledby="lab-speed-label">
              {speeds.map(value => <button key={value} type="button" aria-pressed={speed === value} onClick={() => setSpeed(value)}>{value}×</button>)}
            </div>
          </div>
        </div>
        <div className="lab-toolbar">
          <div className="lab-buttons"><button className="p-button primary" onClick={() => {
            if (elapsed >= end) setClock(0);
            setRunning(!(running && elapsed < end));
          }}>{running && elapsed < end ? <Pause size={16}/> : <Play size={16}/>}
            {running && elapsed < end ? 'Pause simulation' : elapsed >= end ? 'Replay' : elapsed ? 'Resume' : 'Run simulation'}</button>
            <button className="p-button ghost" disabled={finished} onClick={advance}><StepForward size={16}/> Next event</button>
            <button className="p-button ghost" onClick={() => { reset();setEpoch(value => value+1); }}><RotateCcw size={16}/> Reset</button>
          </div>
          <div className="lab-status"><span className="lab-state" data-state={label.toLowerCase()}><CircleDot size={14}/> Simulation · {label}</span>
            <span className="lab-time"><Clock3 size={14}/>{(elapsed/1000).toFixed(1)} s / {(end/1000).toFixed(1)} s</span>
            {template.cron && <span className="lab-cron">Paused cron · {template.cron} · weekdays at 09:00</span>}
          </div>
        </div>
      </div>
      <div className="lab-grid"><SimulationGraph key={template.id+epoch} steps={template.steps} trigger={template.cron ? 'cron':'manual'}
        selected={selection} states={states} onSelect={setSelection}/>
        <aside className="lab-inspector" aria-label="Node inspector">
          <div className="lab-inspector-heading"><h2>Node inspector</h2><span>{template.steps.length} steps</span></div>
          <PlaygroundSelect label="Inspect node" value={inspect.id}
            options={template.steps.map(step=>({value:step.id,label:step.id,detail:step.type}))} onChange={setSelection}/>
          <dl className="lab-node-details">
            <div><dt>Action</dt><dd>{inspect.type}</dd></div>
            <div><dt>Status</dt><dd><span className="lab-state" data-state={state?.state || 'pending'}><CircleDot size={12}/>{state?.state || 'pending'}</span></dd></div>
            <div><dt>Depends on</dt><dd>{('depends_on' in inspect && inspect.depends_on?.length) ? inspect.depends_on.map((id:string)=><span key={id} className="lab-dependency">{id}</span>) : 'Trigger'}</dd></div>
          </dl>
          {nextAttempt&&<p className="lab-retry">Next attempt in {((nextAttempt.time-elapsed)/1000).toFixed(1)} s of simulated time.</p>}
          <div className="lab-inspector-section"><h3>Workflow context</h3><p>{template.requirements || template.description}</p></div>
          {template.demoInputs && <Code title="Sample run inputs" value={JSON.stringify(template.demoInputs,null,2)}/>}
          {state?.output ? <Code title="Simulated output" value={JSON.stringify(state.output,null,2)}/> :
            <div className="lab-output-empty"><Terminal size={18} aria-hidden="true"/><div><strong>No output yet</strong><p>Run the simulation to inspect a completed node.</p></div></div>}
        </aside>
      </div>
      <div className="lab-history"><div className="lab-history-toolbar">
        <div className="public-tabs lab-tabs">{['Timeline','JSON'].map(value => <button key={value} aria-pressed={value === tab}
          onClick={()=>setTab(value)}>{value}</button>)}</div>
        <div className="lab-history-actions"><button className="p-button ghost" onClick={download}><Download size={15}/> Export JSON</button>
          <button className="p-button ghost" onClick={()=>void share()}><Link2 size={15}/> Copy scenario link</button></div>
        </div>
        {shareStatus&&<p className="lab-note" role="status">{shareStatus}</p>}
        {tab === 'JSON' ? <Code title="Portable workflow" value={JSON.stringify(workflowDocument(template),null,2)}/> :
          <><div className="timeline" role="region" aria-label="Execution timeline" tabIndex={0}>
            {visible.length ? <ol>{visible.map((event,index)=><li key={index}><time>{(event.time/1000).toFixed(2)} s</time>
              <button onClick={()=>setSelection(event.id)}>{event.id}</button><span data-state={event.state}>{event.message}</span></li>)}</ol> :
              <p><Terminal size={17}/> Steps appear here when the simulation runs.</p>}</div>
            <span className="visually-hidden" role="status">{label}</span></>}
      </div>
    </section>
    {template.id === 'idempotency' && <section className="panel-public receipt-lab">
      <h2>Idempotency requests</h2><p>Send a fixed example key twice, then send it against a different workflow.</p>
      <div className="public-tabs"><button onClick={()=>send(false)}>Send or repeat request</button>
        <button onClick={()=>send(true)}>Reuse key on a different workflow</button></div>
      {activity.map((value,index)=><p key={index} className="receipt-line" role="status">{value.status === 409
        ? '409 Conflict · ' + value.error : '202 Accepted · ' + value.execution_id + (value.reused ? ' · original receipt' : '')}</p>)}
    </section>}
    <p className="lab-note"><a href={sitePath('/templates/')}>Browse real workflow templates <ArrowRight size={15}/></a></p>
  </div>;
}
