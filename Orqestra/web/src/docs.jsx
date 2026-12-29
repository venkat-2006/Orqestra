import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import { Code, External, REPO, repositoryFile } from './identity';

const topics = [
  ['getting-started','Getting started','Build a workflow from supported actions, validate the dependencies, and save before triggering. Begin with a log action so you can inspect the persisted result without a network request.', 'node cli/index.js --help','DEVELOPMENT.md'],
  ['installation','Installation','Use a maintained Node.js release (22.13 or newer), PostgreSQL 16 and Redis 7. Extract a verified candidate archive and compare its SHA-256 with the paired manifest. Configure private environment values before starting each role.', 'npm ci --omit=dev\nnpm run preflight\nnode scripts/service.js api','INSTALL.md'],
  ['architecture','Architecture','Fastify atomically records the execution and its outbox intent in PostgreSQL. The dispatcher publishes the job to BullMQ. Workers execute the saved graph and record durable checkpoints. PostgreSQL owns the execution state; Redis handles delivery and retained job evidence.', null,'PRODUCTION.md'],
  ['workflows','Workflow and action reference','A workflow has a trigger, named actions and dependencies. Log writes a message, HTTP requests an approved endpoint, and Collect returns successful dependency outputs. Trusted action extensions must be vetted and side-effect-free. Exported definitions use orqestra/v1.', 'apiVersion: orqestra/v1\nkind: Workflow\nspec:\n  name: Hello\n  trigger_type: manual\n  config:\n    steps:\n      - id: hello\n        type: log\n        message: Hello from Orqestra','DEVELOPMENT.md'],
  ['dag','DAG execution','Ready steps run in parallel up to worker limits. Steps wait for successful dependencies and are skipped if a prerequisite fails. Recovered executions resume from durable checkpoints where safe.', null,'DEVELOPMENT_ROADMAP.md'],
  ['scheduling','Scheduling','Use a five- or six-field cron expression supported by the parser. The deployment should use a consistent scheduler timezone. A configured schedule stays inactive while global polling is paused.', '0 9 * * 1-5  # weekdays at 09:00 in the scheduler timezone','OPERATIONS.md'],
  ['cli','CLI commands','Use your API origin and a user JWT for workflow access. CLI logs show persisted step output. Saved CLI login uses Windows DPAPI.', 'node cli/index.js health\nnode cli/index.js workflow list\nnode cli/index.js execution history','DEVELOPMENT.md'],
  ['api','REST API and authentication','Authenticated resources are owner-scoped. Supply a JWT as a bearer token and use OpenAPI to check the request and response schemas. Operator access uses a distinct capability.', 'GET /executions\nAuthorization: Bearer <session-jwt>','Orqestra/docs/openapi.json'],
  ['idempotency','Idempotency and rate limits','Repeat a manual trigger with its original Idempotency-Key to receive the same execution identity. Reusing a key with different request semantics returns 409. Respect Retry-After on 429 responses.', 'POST /executions/42/trigger\nIdempotency-Key: <unique-request-key>','README.md'],
  ['monitoring','Monitoring and recovery','Use liveness for process health and readiness for PostgreSQL and Redis. Authorized operators can inspect service heartbeats, queues, outbox and durable failure evidence. Review uncertain external effects before any disposition.', 'GET /live\nGET /ready\nGET /ops/status','OPERATIONS.md'],
  ['troubleshooting','Troubleshooting','Check readiness, then view scoped execution evidence and inspect dispatcher and worker heartbeats. Keep original receipts and job evidence while investigating. Rehearse backup restoration in isolated services.', 'npm run preflight\nnode cli/index.js health','OPERATIONS.md'],
  ['production','Production deployment and security','Keep listeners on loopback and configure a private HTTPS proxy where authorized. Use least-privilege PostgreSQL, authenticated Redis, protected environment values and verified backups. Never enable external ingress from the local deployment by default.', null,'PRODUCTION.md'],
  ['limitations','Known limitations','The current release candidate does not include a webhook trigger endpoint, automatic data retention, MFA or per-operator identities. HTTP side effects are not guaranteed exactly once. Public release requires publication approval and license confirmation.', null,'RELEASE_NOTICES.md']
];
function readTopic() { return location.hash.slice(1) || topics[0][0]; }
export default function Docs() {
  const [selected,setSelected] = useState(readTopic);
  const [query,setQuery] = useState('');
  useEffect(()=>{const change=()=>setSelected(readTopic());window.addEventListener('hashchange',change);
    return ()=>window.removeEventListener('hashchange',change);},[]);
  const index = Math.max(0,topics.findIndex(topic=>topic[0]===selected));
  const [slug,title,description,code,file] = topics[index];
  useEffect(()=>{
    if (location.hash) document.getElementById(slug)?.scrollIntoView({block:'start'});
  },[slug]);
  const results = topics.filter(topic=>topic.slice(1,3).join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="wrap public-page docs-layout">
    <header className="page-intro"><span className="eyebrow">Developer documentation</span><h1>Documentation.</h1>
      <p>Install Orqestra, define a workflow and understand what happens at each execution boundary.</p></header>
    <div className="docs-grid"><aside className="docs-nav panel-public">
      <label><Search size={16}/><input className="public-field" placeholder="Search documentation" aria-label="Search documentation"
        value={query} onChange={event=>setQuery(event.target.value)}/></label>
      <nav aria-label="Documentation topics">{results.map(([id,name])=><a key={id} href={'#'+id}
        aria-current={id===slug?'location':undefined}>{name}</a>)}</nav>
      {!results.length&&<p role="status">No topics match your search.</p>}
    </aside>
    <article className="docs-article panel-public" id={slug} key={slug}>
      <span className="eyebrow">Orqestra documentation</span><h2>{title}</h2><p>{description}</p>
      {code&&<Code title="Example" value={code}/>}
      <div className="docs-references"><External href={repositoryFile(file)}>Source guide on GitHub</External>
        <External href="/openapi.json">OpenAPI</External><External href={REPO}>Repository</External></div>
      <nav className="docs-next" aria-label="Adjacent topics">
        {topics[index-1]&&<a href={'#'+topics[index-1][0]}><ArrowLeft size={14}/>{topics[index-1][1]}</a>}
        {topics[index+1]&&<a href={'#'+topics[index+1][0]}>{topics[index+1][1]}<ArrowRight size={14}/></a>}
      </nav>
    </article></div>
  </div>;
}
