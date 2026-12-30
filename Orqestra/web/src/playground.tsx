import { sitePath } from './site-path.mjs';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CircleDot, Pause, Play, RotateCcw, StepForward, Terminal } from 'lucide-react';
import { catalog, templateById, workflowDocument } from './catalog.mjs';
import { simulationPlan, simulatedRequest } from './simulation.mjs';
import Flow from './flow';
import { Code } from './identity';

type Entry = { id:string; time:number; state:string; message:string; output?:unknown };
type Receipt = ReturnType<typeof simulatedRequest>;
const speeds = [0.5,1,2,4];
const scenarios = ['success','transient','permanent'];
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
      <div className="lab-controls"><label>Workflow<select className="public-field" aria-label="Workflow" value={template.id} onChange={e => {
        const next = templateById(e.target.value);
        if (!next) return;
        setId(next.id);setScenario(next.scenario || 'success');setSelection(next.steps[0].id);setEpoch(value => value+1);reset();
      }}>{catalog.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Scenario<select className="public-field" aria-label="Scenario" value={scenario} onChange={e => { setScenario(e.target.value);reset(); }}>
        <option value="success">Success</option><option value="transient">Transient failure</option><option value="permanent">Permanent failure</option>
      </select></label>
      <label>Execution speed<select className="public-field" aria-label="Execution speed" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
        {speeds.map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
      <div className="lab-buttons"><button className="p-button primary" onClick={() => {
        if (elapsed >= end) setClock(0);
        setRunning(!(running && elapsed < end));
      }}>{running && elapsed < end ? <Pause size={15}/> : <Play size={15}/>}
        {running && elapsed < end ? 'Pause simulation' : elapsed >= end ? 'Replay' : elapsed ? 'Resume' : 'Run simulation'}</button>
        <button className="p-button ghost" disabled={finished} onClick={advance}><StepForward size={15}/> Next event</button>
        <button className="p-button ghost" onClick={() => { reset();setEpoch(value => value+1); }}><RotateCcw size={15}/> Reset</button></div>
      </div>
      <div className="lab-status"><span><CircleDot size={14}/> Simulation · {label}</span><span>{(elapsed/1000).toFixed(1)} s / {(end/1000).toFixed(1)} s</span>
        {template.cron && <span>Paused cron · {template.cron} · weekdays at 09:00</span>}</div>
      <div className="lab-grid"><SimulationGraph key={template.id+epoch} steps={template.steps} trigger={template.cron ? 'cron':'manual'}
        selected={selection} states={states} onSelect={setSelection}/>
        <aside className="lab-inspector"><span className="eyebrow">Node inspector</span>
          <label>Inspect node<select className="public-field" value={inspect.id} onChange={e=>setSelection(e.target.value)}>
            {template.steps.map(step=><option key={step.id}>{step.id}</option>)}</select></label>
          <dl><div><dt>Action</dt><dd>{inspect.type}</dd></div><div><dt>Status</dt><dd>{state?.state || 'pending'}</dd></div>
          <div><dt>Depends on</dt><dd>{('depends_on' in inspect && inspect.depends_on?.join(', ')) || 'Trigger'}</dd></div></dl>
          {nextAttempt&&<p>Next attempt in {((nextAttempt.time-elapsed)/1000).toFixed(1)} s of simulated time.</p>}
          <p>{template.requirements || template.description}</p>
          {template.demoInputs && <Code title="Sample run inputs" value={JSON.stringify(template.demoInputs,null,2)}/>}
          {state?.output ? <Code title="Simulated output" value={JSON.stringify(state.output,null,2)}/> : <p>Run the simulation to inspect a completed node.</p>}
        </aside>
      </div>
      <div className="lab-history"><div className="public-tabs">{['Timeline','JSON'].map(value => <button key={value} aria-pressed={value === tab}
        onClick={()=>setTab(value)}>{value}</button>)}<button onClick={download}>Export JSON</button>
        <button onClick={()=>void share()}>Copy scenario link</button></div>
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
