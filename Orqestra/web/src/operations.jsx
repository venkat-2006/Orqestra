import { useState } from 'react';
import { Data, Heading, Json, Notice, Status, useData } from './components.jsx';

function OperatorStatus({ operatorApi }) {
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState('');
  const [page, setPage] = useState(0);
  const status = useData(operatorApi, '/ops/status', refresh);
  const unresolved = useData(operatorApi, '/ops/executions?after=' + page, refresh);
  const evidence = useData(operatorApi, selected && '/ops/executions/' + selected, refresh);
  return <>
    <section className="panel mt-5">
      <div className="flex items-center justify-between gap-3"><h2>Service status</h2>
        <button className="button" onClick={() => setRefresh(refresh + 1)}>Refresh</button></div>
      <Data state={status}>{data => <>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(data.heartbeats?.services ?? {}).map(([name, service]) =>
            <div key={name} className="service"><span>{name}</span> <Status value={service.state} /></div>)}
        </div>
        {data.heartbeats?.partial && <Notice>The heartbeat scan is partial.</Notice>}
        {Object.entries({ PostgreSQL: data.postgres, Queues: data.queues }).map(([label, value]) =>
          <details className="step-result" key={label}><summary>{label}</summary>
            {value ? <Json value={value} /> : <Notice>This dependency is currently unavailable.</Notice>}
          </details>)}
      </>}</Data>
    </section>
    <section className="panel mt-5">
      <h2>Unresolved managed executions</h2>
      <Data state={unresolved}>{data => <>
        {data.executions.length === 0 ? <Notice>No unresolved managed executions on this page.</Notice> :
          <ul className="mt-3 space-y-2">{data.executions.map(run => <li key={run.id} className="service">
            <button className="link" onClick={() => setSelected(String(run.id))}>Inspect #{run.id}</button>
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
      }}>
        <label>Execution ID<input name="execution" type="number" min="1" max="2147483647" required /></label>
        <button className="button" type="submit">Inspect evidence</button>
      </form>
      {selected && <div className="mt-3">
        <h3>Execution #{selected}</h3>
        <Data state={evidence}>{result => <Json value={result} />}</Data>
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
