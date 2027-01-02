import { siteOnly, sitePath } from './site-path.mjs';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Search, X } from 'lucide-react';
import { Code, External, VERSION, repositoryFile } from './identity';

const topics = [
  ['getting-started','Getting started','Try a simulated run in the public playground. To execute a real workflow and inspect its saved results, install Orqestra on your own infrastructure and start with the bundled log workflow.', 'node cli/index.js --help','INSTALL.md'],
  ['editions','Availability','Orqestra Self-hosted runs the dashboard and workflow engine on your infrastructure. The free public playground, templates and documentation are available without an account. Managed cloud execution is unavailable. Stable release publication is pending.', null,'INSTALL.md'],
  ['integrations','Developer starter projects','Start with an Express order receiver, signed GitHub issue intake, an allowlisted health check, scheduled reporting, or a background processing example. Use a scoped key and preserve the original application event ID when retrying.', 'orqestra workflow import examples/order-workflow.yaml','Orqestra/examples/starters/README.md'],
  ['workflow-sync','Synchronize a Git-managed definition','Validate the file offline and preview the change without writing. Pass the reviewed revision with --apply. A stale token, step removal or trigger and schedule changes require a new review.', 'orqestra workflow check workflows/report.yaml\norqestra workflow sync 42 workflows/report.yaml\norqestra workflow sync 42 workflows/report.yaml --apply --revision <reviewed-token>','DEVELOPMENT.md'],
  ['installation','Installation','Install Node.js 22 LTS (22.13 or newer) or 24 LTS, PostgreSQL 16 and Redis 7. Verify the archive checksum before extracting it. From the extracted package, install dependencies and follow the installation guide for configuration and migrations. After preflight passes, start each role in its own console with cron polling paused. Check /ready on your instance before opening the dashboard.', 'npm ci --omit=dev\nnpm run preflight\nnode scripts/service.js worker\nnode scripts/service.js dispatcher\nnode scripts/service.js dlq\nnode scripts/service.js scheduler\nnode scripts/service.js api','INSTALL.md'],
  ['configuration','Configuration','Use a private environment file to configure PostgreSQL, Redis, the API port and the JWT secret. The API listens on loopback. Enable cron polling only after reviewing existing schedules. Set DASHBOARD_ENABLED to serve the dashboard.', 'DASHBOARD_ENABLED=true\nSCHEDULER_ENABLED=false','PRODUCTION.md'],
  ['first-workflow','First workflow','Try a simulation in the public playground. For a real run, sign in to your own Orqestra dashboard, open the Hello Orqestra template and save it. Run the saved workflow and open its execution details. Log, collect and select-fields work without external services.', 'node cli/index.js workflow check examples/log-workflow.yaml\nnode cli/index.js workflow create examples/log-workflow.yaml\nnode cli/index.js workflow run <workflow-id>\nnode cli/index.js execution logs <execution-id>','DEVELOPMENT.md'],
  ['architecture','Architecture','Fastify atomically records the execution and its outbox intent in PostgreSQL. The dispatcher publishes the job to BullMQ. Workers execute the saved graph and record durable checkpoints. PostgreSQL owns the execution state; Redis handles delivery and retained job evidence.', null,'PRODUCTION.md'],
  ['workflows','Workflow and action reference','A workflow has a trigger, named actions and dependencies. Log writes a message, HTTP requests an approved endpoint, and Collect returns successful dependency outputs. Trusted action extensions must be vetted and side-effect-free. Exported definitions use orqestra/v1.', 'apiVersion: orqestra/v1\nkind: Workflow\nspec:\n  name: Hello\n  trigger_type: manual\n  config:\n    steps:\n      - id: hello\n        type: log\n        message: Hello from Orqestra','DEVELOPMENT.md'],
  ['changes','Review workflow changes','Compare the draft with the last loaded or saved definition. The preview separates canvas positions from execution changes. Save conflicts return 412 and preserve the draft.', 'GET /workflows/42\n\nPUT /workflows/42\nIf-Workflow-Revision: <revision-from-get>','README.md'],
  ['revisions','Compare and restore workflow revisions','Open Revision history in the editor and choose a recorded definition. Compare graphs or inspect the JSON and YAML side by side. Restoring creates a new revision and pauses any restored cron schedule. A migration baseline records the present definition without guessing earlier changes.', 'orqestra workflow revisions 42\norqestra workflow compare 42 1 2\norqestra workflow restore 42 1 --revision <current-token>','DEVELOPMENT.md'],
  ['inputs','Typed manual run inputs','Use a workflow-inputs root step to read declared string, integer, and boolean inputs. Accepted values and resolved defaults are persisted with the execution. Use non-secret values and repeat the original payload when retrying an idempotent request.', 'POST /executions/42/trigger\nContent-Type: application/json\nIdempotency-Key: <unique-request-key>\n\n{"inputs":{"region":"west","days":7}}','DEVELOPMENT.md'],
  ['dag','DAG execution','Ready steps run in parallel up to worker limits. Steps wait for successful dependencies and are skipped if a prerequisite fails. Recovered executions resume from durable checkpoints where safe.', null,'DEVELOPMENT_ROADMAP.md'],
  ['scheduling','Scheduling','Use a five- or six-field cron expression supported by the parser. The deployment should use a consistent scheduler timezone. A configured schedule stays inactive while global polling is paused.', '0 9 * * 1-5  # weekdays at 09:00 in the scheduler timezone','OPERATIONS.md'],
  ['retries','Retries, timeouts and checkpoints','Action retries handle eligible transient errors within the action policy. Infrastructure retries recover eligible delivery failures. Completed checkpoints are preserved. If an HTTP action stops after sending and before recording its outcome, recovery requires established idempotency or operator review.', null,'OPERATIONS.md'],
  ['cli','CLI commands','Use your API origin and a user JWT for workflow access. CLI logs show persisted step output. Saved CLI login uses Windows DPAPI.', 'node cli/index.js health\nnode cli/index.js workflow list\nnode cli/index.js execution history','DEVELOPMENT.md'],
  ['api','REST API and authentication','Authenticated resources are owner-scoped. Supply a JWT as a bearer token and use OpenAPI to check the request and response schemas. Operator access uses a distinct capability.', 'GET /executions\nAuthorization: Bearer <session-jwt>','Orqestra/docs/openapi.json'],
  ['idempotency','Idempotency and rate limits','Repeat a manual trigger with its original Idempotency-Key to receive the same execution identity. Reusing a key with different request semantics returns 409. Respect Retry-After on 429 responses.', 'POST /executions/42/trigger\nIdempotency-Key: <unique-request-key>','README.md'],
  ['application-integration','Run a workflow from your application','Install the SDK from the verified release archive into your server. Import the paid order YAML once. Use your application event ID as the replay key and inspect the resulting checkpoint through the SDK or workspace.', 'orqestra workflow import examples/order-workflow.yaml\nnpm install /path/to/package/sdk','DEVELOPMENT.md'],
  ['developer-keys','Developer API keys','In Settings, issue a one-time bearer key restricted to one workflow and the permissions your application needs. Supply it to the server-side SDK as apiKey.', 'orqestra api-key create 42 order-service --scopes execution:trigger,execution:read','INTEGRATIONS.md'],
  ['webhook-delivery','Signed private webhooks','Enable delivery only on private ingress. Sign the exact UTF-8 body with the current timestamp and a stable delivery ID. Retrying the same ID and inputs returns the same execution.', 'orqestra webhook inspect 42\norqestra webhook rotate 42','INTEGRATIONS.md'],
  ['branches','Conditional execution','A branch evaluates one successful dependency and records the decision. Unselected paths are skipped. An any-selected join waits for terminal dependencies and receives only successful selected outputs.', 'orqestra workflow import examples/order-routing.yaml','INTEGRATIONS.md'],
  ['vault','Encrypted HTTP credentials','Store an origin-bound bearer credential in Settings, then select its exact version in an HTTP step. The worker records only HTTP status, and requests with uncertain outcomes require review.', 'orqestra credential list','INTEGRATIONS.md'],
  ['dead-letter','Dead-letter queue and recovery','The DLQ consumes eligible delivery failure notices. PostgreSQL retains the durable evidence. Reconciliation checks execution checkpoints and retained jobs before making an eligible transition. Review uncertain external outcomes manually.', null,'OPERATIONS.md'],
  ['portability','JSON and YAML','Portable orqestra/v1 documents contain the workflow definition and optional visual layout. Exports omit ownership and execution history. Review imported actions and schedules before running them.', null,'DEVELOPMENT.md'],
  ['trusted-actions','Trusted action registry','Select fields projects exact top-level keys from one successful dependency. Rename fields additionally maps those keys to unique output names. Both report absent source keys and perform no network requests.', null,'DEVELOPMENT.md'],
  ['monitoring','Monitoring and recovery','Use liveness for process health and readiness for PostgreSQL and Redis. Authorized operators can inspect service heartbeats, queues, outbox and durable failure evidence. Review uncertain external effects before any disposition.', 'GET /live\nGET /ready\nGET /ops/status','OPERATIONS.md'],
  ['troubleshooting','Troubleshooting','Check readiness, then view scoped execution evidence and inspect dispatcher and worker heartbeats. Keep original receipts and job evidence while investigating. Rehearse backup restoration in isolated services.', 'npm run preflight\nnode cli/index.js health','OPERATIONS.md'],
  ['production','Production deployment and security','Keep listeners on loopback and configure a private HTTPS proxy where authorized. Use least-privilege PostgreSQL, authenticated Redis, protected environment values and verified backups. Never enable external ingress from the local deployment by default.', null,'PRODUCTION.md'],
  ['backups','Backup and restore','Capture PostgreSQL and Redis evidence in a private directory outside Git. Verify checksums and rehearse both restores in isolation. Compare the original records, checkpoints, receipts and retained jobs before opening intake.', null,'OPERATIONS.md'],
  ['limitations','Known limitations','Webhook delivery requires explicitly configured private ingress. Managed cloud execution and public signup are unavailable. Live OAuth and external provider delivery remain unverified. Retention is operator-managed and uncertain external effects can require manual review.', null,'RELEASE_NOTICES.md']
];
const groups = [
  ['Getting started',['getting-started','installation','configuration','first-workflow','editions']],
  ['Core concepts',['architecture','workflows','changes','revisions','inputs','branches','dag','scheduling']],
  ['Reliability',['retries','idempotency','dead-letter']],
  ['Developer tools',['cli','api','application-integration','developer-keys','webhook-delivery','vault','portability','trusted-actions']],
  ['Operations',['monitoring','production','backups','troubleshooting','limitations']]
];
const ordered = groups.flatMap(([,ids])=>ids.map(id=>topics.find(topic=>topic[0]===id)));
function readFragment() { return location.hash.slice(1); }
export default function Docs() {
  const [fragment,setFragment] = useState(readFragment);
  const [query,setQuery] = useState('');
  const [platform,setPlatform] = useState('Linux');
  const [language,setLanguage] = useState('HTTP');
  const search = useRef(null);
  const searchInput = useRef(null);
  const mobileTopics = useRef(null);
  const heading = useRef(null);
  const focusTopic = useRef(false);
  const openSearch = useCallback(() => {
    if (search.current.open) return;
    search.current.showModal();
    searchInput.current.focus();
  }, []);
  useEffect(()=>{const change=()=>setFragment(readFragment());window.addEventListener('hashchange',change);
    return ()=>window.removeEventListener('hashchange',change);},[]);
  useLayoutEffect(() => {
    if (focusTopic.current) {
      focusTopic.current = false;
      heading.current?.focus({ preventScroll: true });
    }
    // Hash targets for another topic only exist once React has rendered it.
    if (fragment) document.getElementById(fragment)?.scrollIntoView();
  }, [fragment]);
  useEffect(()=>{
    const keyboard = event => {
      if ((event.ctrlKey||event.metaKey) && event.key.toLowerCase()==='k') {
        event.preventDefault();
        openSearch();
      }
    };
    addEventListener('keydown',keyboard);
    return ()=>removeEventListener('keydown',keyboard);
  },[openSearch]);
  function selectTopic(event) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (search.current.open) search.current.close();
    mobileTopics.current.open = false;
    if (location.hash === event.currentTarget.hash) heading.current?.focus();
    else focusTopic.current = true;
  }
  const index = Math.max(0,ordered.findIndex(topic=>topic[0]===fragment.split('--')[0]));
  const [slug,title,description,code,file] = ordered[index];
  const results = ordered.filter(topic=>topic.slice(1,3).join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const group = groups.find(([,ids])=>ids.includes(slug))[0];
  const links = valid => groups.map(([heading,ids]) => {
    const matches = valid.filter(([id])=>ids.includes(id));
    return matches.length > 0 && <section key={heading}><h3>{heading}</h3>{matches.map(([id,name])=>
      <a key={id} href={'#'+id} onClick={selectTopic} aria-current={id===slug?'location':undefined}>{name}</a>)}</section>;
  });
  const command = slug === 'installation' && platform === 'Windows' ? code.replaceAll('npm ','npm.cmd ') :
    slug === 'api' && language === 'cURL' ? 'curl -H "Authorization: Bearer <session-jwt>" ' + (siteOnly ? '<your-orqestra-origin>' : 'http://127.0.0.1:3001') + '/executions' : code;
  return <div className="wrap public-page docs-layout">
    <header className="docs-mast"><div><span className="eyebrow">Developer guide · {VERSION}</span><h1>Documentation.</h1></div>
      <button className="p-button ghost" onClick={openSearch}><Search size={16}/> Search <kbd>Ctrl K</kbd></button></header>
    <dialog ref={search} className="docs-search" aria-labelledby="search-title">
      <header><h2 id="search-title">Search documentation</h2><button aria-label="Close search" className="p-button ghost" onClick={()=>search.current.close()}><X size={16}/></button></header>
      <input ref={searchInput} className="public-field" placeholder="Find a topic" aria-label="Search documentation" value={query}
        onChange={event=>setQuery(event.target.value)}/>
      <nav aria-label="Search results">{results.map(([id,name])=><a key={id} href={'#'+id} onClick={selectTopic}>{name}</a>)}</nav>
      {!results.length&&<p role="status">No topics match your search.</p>}
    </dialog>
    <div className="docs-grid"><aside className="docs-nav">
      <details ref={mobileTopics} className="docs-mobile"><summary>Documentation topics</summary><nav aria-label="Mobile documentation topics">{links(ordered)}</nav></details>
      <nav className="docs-desktop" aria-label="Documentation topics">{links(ordered)}<a className="p-button ghost" href={sitePath('/docs/api/')}>Interactive API reference</a></nav>
    </aside>
    <article className="docs-article" id={slug} key={slug}>
      <nav aria-label="Breadcrumb" className="docs-crumb"><a href={sitePath('/docs/')}>Docs</a><span>{group}</span></nav>
      <h2 ref={heading} tabIndex={-1}>{title}</h2><p>{description}</p>
      {slug==='installation' && <div className="public-tabs" role="group" aria-label="Platform">{['Linux','Windows'].map(value=>
        <button key={value} aria-pressed={value===platform} onClick={()=>setPlatform(value)}>{value}</button>)}</div>}
      {slug==='api' && <div className="public-tabs" role="group" aria-label="Example language">{['HTTP','cURL'].map(value=>
        <button key={value} aria-pressed={value===language} onClick={()=>setLanguage(value)}>{value}</button>)}</div>}
      {command&&<div id={slug+'--example'}><Code title="Example" value={command}/></div>}
      <div id={slug+'--references'} className="docs-references"><External href={repositoryFile(file)}>{slug==='installation' ? 'Full installation guide' : 'Source guide'}</External>
        <External href={sitePath('/docs/api/')}>Interactive API reference</External></div>
      <nav className="docs-next" aria-label="Adjacent topics">
        {ordered[index-1]&&<a href={'#'+ordered[index-1][0]} onClick={selectTopic}><ArrowLeft size={14}/>{ordered[index-1][1]}</a>}
        {ordered[index+1]&&<a href={'#'+ordered[index+1][0]} onClick={selectTopic}>{ordered[index+1][1]}<ArrowRight size={14}/></a>}
      </nav>
    </article><nav aria-label="On this page" className="docs-toc"><strong>On this page</strong><a href={'#'+slug}>{title}</a>
      {command&&<a href={'#'+slug+'--example'}>Example</a>}<a href={'#'+slug+'--references'}>References</a></nav></div>
  </div>;
}
