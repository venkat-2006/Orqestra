import { useEffect, useState } from 'react';
import { Data, Heading, Json, Notice, Status, useData } from './components.jsx';
import { Code } from './identity';

function OperatorStatus({ operatorApi }) {
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState('');
  const [page, setPage] = useState(0);
  const [confirm, setConfirm] = useState('');
  const [operation, setOperation] = useState({});
  const [following, setFollowing] = useState(false);
  const status = useData(operatorApi, '/ops/status', refresh);
  const unresolved = useData(operatorApi, '/ops/executions?after=' + page, refresh);
  const evidence = useData(operatorApi, selected && '/ops/executions/' + selected, refresh);
  useEffect(()=>{
    if (!following) return;
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const retry = Number(status.error?.retryAfter);
      const backoff = status.error ? Math.max(30000, Number.isFinite(retry) ? retry*1000 : 0) : 15000;
      timer=setTimeout(()=>setRefresh(value=>value+1),backoff);
    };
    schedule();
    document.addEventListener('visibilitychange',schedule);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',schedule);};
  },[following,refresh,status.error]);
  return <>
    <section className="panel mt-5">
      <div className="flex items-center justify-between gap-3"><h2>Service status</h2>
        <div className="flex flex-wrap gap-2"><button className="button" aria-pressed={following} onClick={()=>setFollowing(!following)}>
          {following?'Pause live status':'Follow live status'}</button>
          <button className="button" onClick={() => setRefresh(refresh + 1)}>Refresh</button></div></div>
      <Data state={status}>{data => <>
        <div className="ops-heartbeats mt-3">
          {Object.entries(data.heartbeats?.services ?? {}).map(([name, service]) =>
            <div key={name} className="service"><span>{name}</span>
              <small>{service.last_seen_age_ms==null?'No heartbeat':Math.floor(service.last_seen_age_ms/1000)+' s ago'}</small>
              <Status value={service.state} /></div>)}
        </div>
        {data.heartbeats?.partial && <Notice>The heartbeat scan is partial.</Notice>}
        <div className="ops-overview">
          <div className="service"><span>PostgreSQL</span><Status value={data.postgres?'ready':'unavailable'}/></div>
          <div className="service"><span>Redis queues</span><Status value={data.queues?'ready':'unavailable'}/></div>
        </div>
        {data.queues && <div className="table-wrap"><table><thead><tr><th>Queue</th><th>Waiting</th><th>Active</th><th>Delayed</th><th>Failed</th><th>Completed</th></tr></thead>
          <tbody>{Object.entries(data.queues).map(([queue,counts])=><tr key={queue}><td>{queue}</td>
            {['wait','active','delayed','failed','completed'].map(key=><td key={key}>{counts[key] ?? '—'}</td>)}</tr>)}</tbody></table></div>}
        {data.postgres && <div className="ops-metrics">{[['Outbox pending',data.postgres.outbox.pending],['Expired claims',data.postgres.outbox.expired_leases],
          ['DLQ notices',data.postgres.failures.total],['Operator review',data.postgres.failures.review_required]].map(([label,count])=><div className="panel metric" key={label}><span>{label}</span><strong>{count}</strong></div>)}</div>}
        {data.postgres && <details className="step-result"><summary>PostgreSQL execution and reconciliation evidence</summary><Json value={data.postgres}/></details>}
      </>}</Data>
    </section>
    <section className="panel mt-5">
      <h2>Unresolved managed executions</h2>
      <Data state={unresolved}>{data => <>
        {data.executions.length === 0 ? <Notice>No unresolved managed executions on this page.</Notice> :
          <ul className="mt-3 space-y-2">{data.executions.map(run => <li key={run.id} className="service">
            <button className="link" onClick={() => {setSelected(String(run.id));setOperation({});setConfirm('');}}>Inspect #{run.id}</button>
            <Status value={run.status} />
          </li>)}</ul>}
        <div className="mt-3 flex gap-2">
          {page !== 0 && <button className="button" onClick={() => setPage(0)}>First page</button>}
          {data.next_after && <button className="button" onClick={() => setPage(data.next_after)}>Next page</button>}
        </div>
      </>}</Data>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        setSelected(new FormData(event.target).get('execution'));
        setOperation({});setConfirm('');
      }}>
        <label>Execution ID<input name="execution" type="number" min="1" max="2147483647" required /></label>
        <button className="button" type="submit">Inspect evidence</button>
      </form>
      {selected && <div className="mt-3">
        <h3>Execution #{selected}</h3>
        <Data state={evidence}>{result => <><div className="ops-evidence-summary">
          <Status value={result.execution?.status}/>
          <span>Queue: {result.queue?.workflow?.state ?? 'Unavailable'}</span>
          <span>{result.checkpoints?.length ?? 0} checkpoints</span>
          {result.requires_operator_review&&<span className="status bad">Review required</span>}
        </div><details open className="step-result"><summary>Raw operator evidence</summary>
          <Code title="Operator evidence" value={JSON.stringify(result,null,2)}/></details>
          {status.data?.recovery_enabled && ['pending','queued','running'].includes(result.execution?.status) &&
            (confirm === selected ? <div className="workspace-filters"><p>Reconcile confirmed infrastructure failure without replaying the workflow?</p>
            <button className="button" disabled={operation.busy} onClick={async()=> {
              setOperation({busy:true});
              try { const reply=await operatorApi('/ops/executions/'+selected+'/reconcile',{method:'POST'});setOperation({message:reply.result});setRefresh(value=>value+1);setConfirm(''); }
              catch (error) {setOperation({error});}
            }}>Confirm reconciliation</button><button className="button" onClick={()=>setConfirm('')}>Cancel</button></div>:
            <button className="button mt-3" onClick={()=>setConfirm(selected)}>Review reconciliation</button>)}
          {operation.error&&<Notice error={operation.error}/>}
          {operation.message&&<Notice>{operation.message}</Notice>}</>}</Data>
      </div>}
    </section>
  </>;
}

export function Operations({ operatorApi, operator, setOperator, publicApi }) {
  const [error, setError] = useState();
  const [busy, setBusy] = useState(false);
  const readiness = useData(publicApi, '/ready');
  return <>
    <Heading title="Operations">
      Service readiness and protected queue, failure, and recovery evidence.
    </Heading>
    <section className="panel">
      <h2>Dependency readiness</h2>
      <Data state={readiness}>{data => <div className="mt-3 flex flex-wrap gap-3">
        <Status value={data.status} />
        {Object.entries(data.dependencies).map(([name, ready]) => <span key={name}>{name} · {ready ? 'available' : 'unavailable'}</span>)}
      </div>}</Data>
    </section>
    <section className="panel mt-5">
      <h2>Operator access</h2>
      {operator ? <button className="button mt-3" onClick={() => setOperator('')}>Lock diagnostics</button> :
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={async event => {
          event.preventDefault();
          setBusy(true);
          setError(undefined);
          const form = event.currentTarget;
          const capability = new FormData(form).get('operator');
          try {
            await publicApi('/ops/status', { token: capability });
            setOperator(capability);
            form.reset();
          } catch (failure) { setError(failure); } finally { setBusy(false); }
        }}>
          <label>Operator capability<input name="operator" type="password" autoComplete="off" required /></label>
          <button className="button" disabled={busy} type="submit">Unlock diagnostics</button>
        </form>}
      {error && <Notice error={error} />}
    </section>
    {operator && <OperatorStatus operatorApi={operatorApi} />}
  </>;
}
