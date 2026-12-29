import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, Braces, Check, ChevronRight, Clock3, Database, GitMerge, GitPullRequest,
  Layers3, ListRestart, Play, Radio, Server, ShieldCheck, Terminal, Zap } from 'lucide-react';
import { Code, External, REPO, repositoryFile, VERSION } from './identity';

const previewNodes = [
  { label:'Manual trigger', detail:'Event received', kind:'trigger', Icon:Zap },
  { label:'Fetch events', detail:'Log action', kind:'upper', Icon:Terminal },
  { label:'Fetch usage', detail:'Log action', kind:'lower', Icon:Terminal },
  { label:'Merge results', detail:'Collect outputs', kind:'merge', Icon:GitMerge },
  { label:'Publish summary', detail:'Log action', kind:'finish', Icon:Check }
];
const graphPaths = [
  'M162 125 C205 125 203 63 262 63', 'M162 125 C205 125 203 190 262 190',
  'M399 63 C467 63 449 125 510 125','M399 190 C467 190 449 125 510 125','M647 125 H738'
];
const signals = [
  ['Manual trigger','Accepted'], ['Parallel branches','Completed'], ['Merge results','Checkpointed'], ['Publish summary','Succeeded']
];

function useAnimationVisibility() {
  const [inView,setInView] = useState(true);
  const [visible,setVisible] = useState(!document.hidden);
  const ref = useRef(null);
  useEffect(()=>{
    const observer = new IntersectionObserver(([entry])=>setInView(entry.isIntersecting));
    observer.observe(ref.current);
    const change=()=>setVisible(!document.hidden);
    document.addEventListener('visibilitychange',change);
    return ()=>{observer.disconnect();document.removeEventListener('visibilitychange',change);};
  },[]);
  return [ref, inView && visible];
}

function HeroGraph() {
  const [playing,setPlaying] = useState(true);
  const [run,setRun] = useState(0);
  const [consoleRef, visible] = useAnimationVisibility();
  return <div className="hero-console" ref={consoleRef}>
    <div className="console-top">
      <div className="console-project"><span className="console-icon"><GitPullRequest size={17}/></span><span><strong>Report pipeline</strong><small>SIMULATED WORKFLOW</small></span></div>
      <button className="p-button ghost" aria-pressed={!playing} onClick={() => setPlaying(!playing)}>{playing ? 'Pause animation' : 'Play animation'}</button>
    </div>
    <div className={'hero-graph ' + (playing && visible ? 'playing' : '')} key={run}>
      <svg aria-hidden="true" viewBox="0 0 900 250" preserveAspectRatio="none">
        {graphPaths.map((path,index) => <path key={index} className="signal-track" d={path}/>)}
        {graphPaths.map((path,index) => <path key={index} className={'signal signal-' + index} d={path} pathLength="100"/>)}
      </svg>
      {previewNodes.map(({label,detail,kind,Icon}) => <div className={'hero-node ' + kind} key={kind}>
        <span className="hero-node-icon"><Icon size={17}/></span><span><strong>{label}</strong><small>{detail}</small></span>
      </div>)}
    </div>
    <div className="console-bottom"><span><i/> {playing ? 'Execution trace' : 'Animation paused'}</span>
      <div className="console-events">{signals.map(([label,status]) => <span key={label} title={label}><Check size={13}/>{status}</span>)}</div>
      <button type="button" onClick={() => { setPlaying(true); setRun(run + 1); }} className="text-button"><ListRestart size={16}/> Replay</button>
    </div>
  </div>;
}

const architecture = [
  ['Clients', 'Dashboard and CLI', 'Build and operate workflows through the same authenticated interface.', Terminal],
  ['Intake', 'Fastify API', 'Validates the request, checks ownership and applies rate limits and idempotency.', ShieldCheck],
  ['Durability', 'PostgreSQL + outbox', 'Commits the execution and dispatch intent together. The scheduler writes to the same path.', Database],
  ['Delivery', 'Redis / BullMQ', 'The dispatcher publishes committed intents. BullMQ delivers jobs and tracks retries.', Radio],
  ['Execution', 'Workers + DAG', 'Workers execute ready branches in parallel and persist checkpoints. Reconciliation inspects durable evidence and the DLQ.', GitMerge]
];
export function Architecture() {
  const [selected,setSelected] = useState(0);
  return <div className="architecture panel-public">
    <div className="arch-nodes">{architecture.map(([role,title,,Icon],index) => <button key={title} type="button"
       aria-pressed={index === selected} onClick={() => setSelected(index)}><Icon size={22}/><span>{role}</span><strong>{title}</strong></button>)}</div>
    <div className="arch-detail" aria-live="polite"><strong>{architecture[selected][1]}</strong><span>{architecture[selected][2]}</span></div>
  </div>;
}
const codeSnippets = {
  CLI: ['Shell', 'node cli/index.js health\nnode cli/index.js auth status\nnode cli/index.js workflow list\nnode cli/index.js execution history'],
  API: ['HTTP', 'POST /executions/42/trigger\nAuthorization: Bearer <session-jwt>\nIdempotency-Key: <unique-request-key>\n\nHTTP/1.1 202 Accepted'],
  JSON: ['Portable workflow', JSON.stringify({apiVersion:'orqestra/v1',kind:'Workflow',spec:{name:'Hello',trigger_type:'manual',config:{steps:[{id:'hello',type:'log',message:'Hello from Orqestra'}]}}},null,2)],
  YAML: ['Portable workflow', 'apiVersion: orqestra/v1\nkind: Workflow\nspec:\n  name: Hello\n  trigger_type: manual\n  config:\n    steps:\n      - id: hello\n        type: log\n        message: Hello from Orqestra'],
  Windows: ['PowerShell', 'Get-FileHash -Algorithm SHA256 .\\orqestra-<version>.tgz\nnpm.cmd ci --omit=dev\nnpm.cmd run preflight\nnode scripts/service.js api'],
  Linux: ['Shell', 'sha256sum -c SHA256SUMS.txt\nnpm ci --omit=dev\nnpm run preflight\nnode scripts/service.js api']
};
export function DeveloperCode() {
  const [active,setActive] = useState('CLI');
  return <div><div className="public-tabs" role="group" aria-label="Code examples">
    {Object.keys(codeSnippets).map(key => <button key={key} aria-pressed={key === active} onClick={() => setActive(key)}>{key}</button>)}
  </div><Code title={codeSnippets[active][0]} value={codeSnippets[active][1]}/></div>;
}
const faq = [
  ['What is Orqestra?', 'A self-hosted workflow engine and developer workspace. It runs manual and scheduled jobs, tracks step outcomes and provides a CLI and HTTP API.'],
  ['What can a workflow do?', 'Built-in workflow actions write logs, make controlled HTTP requests or collect dependency outputs. Trusted administrators can add vetted action implementations.'],
  ['Where does my data live?', 'Your PostgreSQL and Redis services hold the application records and delivery evidence. The public playground runs entirely in the browser.'],
  ['How do schedules work?', 'Cron schedules follow the configured scheduler environment. Production starts with the scheduler paused. Review schedules before enabling polling.'],
  ['What happens if an action fails?', 'Eligible transient failures can retry. Failed dependencies skip downstream steps. Infrastructure failures may become durable dead-letter evidence. Uncertain external outcomes require operator review.'],
  ['Can I install it today?', 'Yes, from source or the verified candidate CI artifact. Public publication and license confirmation are separate decisions.']
];

export default function Landing() {
  const [illustration, visible] = useAnimationVisibility();
  return <>
    <section className="hero wrap">
      <div className="hero-lead"><div className="version-mark"><i/> Self-hosted orchestration <span>{VERSION}</span></div>
      <h1>Everything<br/>in <em>sync.</em></h1>
      <p>Build workflows as connected steps. Run independent work in parallel and see exactly where execution left off.</p>
      <div className="hero-actions"><a href="/playground/" className="p-button primary"><Play size={16} fill="currentColor"/> Try the playground <ArrowRight size={16}/></a>
        <a href="/docs/#installation" className="p-button ghost">Get started <ArrowUpRight size={15}/></a></div></div>
      <figure ref={illustration} className={'convergence' + (visible ? ' in-view' : '')}>
        <svg viewBox="0 0 520 340" role="img" aria-labelledby="convergence-title">
          <title id="convergence-title">Three independent tasks merge into one checkpoint</title>
          <defs><pattern id="coordinate-grid" width="26" height="26" patternUnits="userSpaceOnUse">
            <path d="M26 0H0V26" fill="none" stroke="currentColor" strokeWidth="1"/>
          </pattern></defs>
          <rect width="520" height="340" fill="url(#coordinate-grid)" className="coordinate-grid"/>
          <g className="convergence-rails">
            <path d="M48 79 H140 C200 79 200 171 270 171 H441"/>
            <path d="M48 171 H441"/>
            <path d="M48 263 H140 C200 263 200 171 270 171"/>
          </g>
          <g className="convergence-signal"><path d="M48 79 H140 C200 79 200 171 270 171 H441"/>
            <path d="M48 171 H441"/><path d="M48 263 H140 C200 263 200 171 270 171"/></g>
          <g className="convergence-pins"><circle cx="48" cy="79" r="11"/><circle cx="48" cy="171" r="11"/><circle cx="48" cy="263" r="11"/></g>
          <circle cx="270" cy="171" r="20" className="convergence-join"/>
          <path className="convergence-tick" d="M260 171l7 7 13-14"/>
          <rect x="421" y="151" width="40" height="40" className="convergence-end"/>
          <path d="m434 164 13 7-13 7z" className="convergence-arrow"/>
          <g className="convergence-label"><text x="33" y="53">FETCH</text><text x="33" y="145">ENRICH</text><text x="33" y="237">VERIFY</text>
            <text x="233" y="222">CHECKPOINT</text><text x="414" y="131">DELIVER</text></g>
        </svg>
        <figcaption><span>Converging branches</span><span>Illustrative trace</span></figcaption>
      </figure>
    </section>
    <section className="wrap hero-trace" aria-label="Simulated workflow trace">
      <HeroGraph/>
      <div className="hero-caption"><span><Server size={15}/> Self-hosted</span><span><GitMerge size={15}/> DAG execution</span><span><Terminal size={15}/> CLI &amp; API</span><a href="#product">Explore the product <ArrowDown size={15}/></a></div>
    </section>

    <section id="product" className="story wrap">
      <div className="section-head"><span className="eyebrow">The workflow workspace</span>
        <h2>From dependencies<br/>to decisions.</h2>
        <p>Define the graph, see which work can run together, and inspect what actually happened.</p></div>
      <div className="feature-layout">
        <article className="feature-build panel-public"><div><GitMerge size={23}/><h3>Build visually.</h3>
          <p>Arrange actions on a canvas. Connect dependencies, validate the DAG and take a workflow definition with you in JSON or YAML.</p>
          <a href="/templates/">Browse workflow templates <ChevronRight size={15}/></a></div>
          <div className="mini-flow"><div><Zap size={17}/> Trigger</div><span/><div><Terminal size={17}/> Log action</div><span/><div><GitMerge size={17}/> Collect</div></div>
        </article>
        <article className="feature-evidence panel-public"><span className="eyebrow">Execution evidence</span><h3>Every step has a record.</h3>
          <ul>{[['Fetch data','Succeeded'],['Build report','Retried'],['Collect outputs','Succeeded']].map(([step,status]) => <li key={step}><span>{step}</span><strong data-state={status}>{status}</strong></li>)}</ul>
          <p>Illustrative trace. Your workspace shows persisted outputs, attempts and checkpoint timing.</p>
        </article>
        <article className="feature-small panel-public"><Clock3 size={22}/><div><h3>Run on your schedule.</h3><p>Use a manual trigger or configure cron with an explicit next occurrence. Enable polling when you’re ready.</p></div></article>
        <article className="feature-small panel-public"><Layers3 size={22}/><div><h3>Watch the whole system.</h3><p>Authorized operators can inspect queue health, outbox state, service heartbeats and durable failure evidence.</p></div></article>
      </div>
    </section>

    <section id="architecture" className="story technical"><div className="wrap">
      <div className="section-head"><span className="eyebrow">Architecture</span><h2>One workflow.<br/>A traceable path.</h2>
        <p>PostgreSQL owns durable execution state. Redis handles job delivery. Select a component to follow the handoff.</p></div>
      <Architecture/>
      <div className="lifecycle"><span>01 <strong>Design the graph</strong></span><span>02 <strong>Choose a trigger</strong></span><span>03 <strong>Execute ready steps</strong></span><span>04 <strong>Inspect the evidence</strong></span></div>
    </div></section>

    <section className="story wrap reliability">
      <div className="section-head"><span className="eyebrow"><ShieldCheck size={16}/> Reliability and security</span><h2>Designed for<br/>the interrupted run.</h2>
        <p>Ownership, predictable admission and durable evidence are built into the execution path.</p></div>
      <div className="fact-list">
        <article><span>01</span><div><h3>Retry with context</h3><p>Checkpoints avoid rerunning completed steps. Backoff applies to eligible failures and retry limits remain bounded.</p></div></article>
        <article><span>02</span><div><h3>Request once, retry safely</h3><p>Scoped idempotency keys return the original execution receipt. Distributed limits protect authentication and execution intake.</p></div></article>
        <article><span>03</span><div><h3>Review uncertain effects</h3><p>HTTP requests use destination checks. Ambiguous external outcomes require review. Eligible delivery failures retain durable DLQ evidence.</p></div></article>
      </div>
    </section>

    <section className="story technical"><div className="wrap measured">
      <div className="section-head"><span className="eyebrow">Measured on a single host</span><h2>A real baseline.</h2>
        <p>Synthetic Windows x64 run with native PostgreSQL 16, WSL Redis, 5,000 seeded executions and loopback requests.</p>
        <External href={repositoryFile('BENCHMARK.md')}>Benchmark method and limits</External></div>
      <div className="benchmark panel-public"><div><strong>14.43 <small>ms</small></strong><span>p95 authenticated overview latency</span></div>
        <div className="benchmark-bars" aria-label="Synthetic log jobs per second"><span>2 worker slots <b>0.64 jobs/s</b></span><i className="bar bar-short"/>
          <span>5 worker slots <b>1.54 jobs/s</b></span><i className="bar"/></div>
        <p>Local warm samples with no TLS proxy or long-running saturation. Production capacity will vary.</p>
      </div>
    </div></section>

    <section className="story wrap developer-section"><div className="section-head"><span className="eyebrow"><Braces size={15}/> Developer experience</span>
      <h2>Yours to script.</h2><p>The dashboard, CLI and API work against the same orchestration engine. Start with a portable definition, then automate how you run it.</p>
      <a href="/docs/api/" className="p-button ghost">API reference <ArrowUpRight size={15}/></a></div><DeveloperCode/></section>

    <section className="story wrap install-section"><div className="installation panel-public">
      <div><span className="eyebrow">Native installation · {VERSION}</span><h2>Run it where<br/>you do your work.</h2>
        <p>Set up Node.js 22.13+, PostgreSQL 16 and Redis 7 on Windows or Linux. Verify the candidate archive using its paired SHA-256 manifest.</p></div>
      <div className="install-actions"><a href="/docs/#installation" className="p-button primary">Installation guide <ArrowRight size={16}/></a>
        <a href={REPO + '/actions'} className="p-button ghost">CI artifacts <ArrowUpRight size={15}/></a>
        <p>Candidate artifacts are available through verified GitHub Actions runs. Public publication and license confirmation are pending.</p></div>
    </div></section>

    <section className="story wrap faq"><div className="section-head"><span className="eyebrow">FAQ</span><h2>Good to know.</h2></div>
      <div>{faq.map(([question,answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>
    </section>
  </>;
}
