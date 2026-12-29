import { useState } from 'react';
import { Data, Heading, Json, Notice, Status, displayDate, useData } from './components.jsx';

const statisticLabels = {
  workflows: 'Workflows', executions: 'Executions', succeeded: 'Succeeded',
  failed: 'Failed', unfinished: 'Unfinished', moved_to_dlq: 'Moved to DLQ'
};

export function Overview({ api }) {
  const summary = useData(api, '/executions/overview');
  const recent = useData(api, '/executions?limit=8');
  return <>
    <Heading title="Overview" actions={<a className="button primary" href="#workflows/new">New workflow</a>} />
    <Data state={summary}>{totals => <div className="metrics-grid">
      {Object.entries(statisticLabels).map(([key, label]) => <div className="metric panel" key={key}>
        <span>{label}</span><strong>{totals[key].toLocaleString()}</strong>
      </div>)}
    </div>}</Data>
    <section className="panel mt-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2>Recent executions</h2><a href="#executions">All executions</a>
      </div>
      <Data state={recent}>{page => <ExecutionTable rows={page.executions} />}</Data>
    </section>
  </>;
}

function ExecutionTable({ rows }) {
  if (!rows.length) return <Notice>No executions found.</Notice>;
  return <div className="table-wrap"><table>
    <thead><tr><th>Execution</th><th>Workflow</th><th>Status</th><th>Attempts</th><th>Started</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <td><a href={'#executions/' + row.id}>#{row.id}</a></td>
      <td><a className="table-link" href={'#workflows/' + row.workflow_id}>{row.workflow_name}</a></td>
      <td><Status value={row.status} />{row.moved_to_dlq && <span className="status bad ml-2">DLQ</span>}</td>
      <td>{row.attempts_started ?? '—'}</td><td>{displayDate(row.started_at)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function ExecutionHistory({ api, workflow }) {
  const [pages, setPages] = useState([null]);
  const before = pages.at(-1);
  const query = new URLSearchParams();
  if (workflow) query.set('workflow_id', workflow);
  if (before) query.set('before', before);
  const state = useData(api, '/executions?' + query);
  return <>
    <Heading title="Executions" actions={workflow && <a className="button" href="#executions">Clear workflow filter</a>}>
      {workflow && 'Runs for workflow #' + workflow}
    </Heading>
    <section className="panel">
      <Data state={state}>{page => <>
        <ExecutionTable rows={page.executions} />
        <div className="mt-4 flex gap-2">
          {pages.length > 1 && <button className="button" onClick={() => setPages(pages.slice(0, -1))}>Earlier page</button>}
          {page.next_before && <button className="button" onClick={() => setPages([...pages, page.next_before])}>Older executions</button>}
        </div>
      </>}</Data>
    </section>
  </>;
}

export function ExecutionDetails({ api, id }) {
  const [refresh, setRefresh] = useState(0);
  const state = useData(api, '/executions/' + id, refresh);
  return <>
    <Heading title={'Execution #' + id} actions={<button className="button" onClick={() => setRefresh(refresh + 1)}>Refresh</button>} />
    <Data state={state}>{({ execution, steps }) => <>
      <section className="panel">
        <h2>Run details</h2>
        <dl className="details-grid mt-4">
          <div><dt>Status</dt><dd><Status value={execution.status} /></dd></div>
          <div><dt>Workflow</dt><dd><a href={'#workflows/' + execution.workflow_id}>#{execution.workflow_id}</a></dd></div>
          <div><dt>Worker attempts</dt><dd>{execution.attempts_started ?? '—'}</dd></div>
          <div><dt>Duration</dt><dd>{execution.duration_ms === null ? '—' : execution.duration_ms + ' ms'}</dd></div>
          <div><dt>Started</dt><dd>{displayDate(execution.started_at)}</dd></div>
          <div><dt>Finished</dt><dd>{displayDate(execution.finished_at)}</dd></div>
          <div><dt>DLQ</dt><dd>{execution.moved_to_dlq ? 'Moved to DLQ' : 'No'}</dd></div>
          {execution.failure_code && <div><dt>Failure category</dt><dd>{execution.failure_code}</dd></div>}
        </dl>
        {execution.final_failure_reason && <p className="notice">{execution.final_failure_reason}</p>}
      </section>
      <section className="panel mt-5">
        <h2>Steps and output</h2>
        {steps.length === 0 && <Notice>No step results have been recorded.</Notice>}
        {steps.map(step => <details className="step-result" key={step.id}>
          <summary><strong>{step.step_id}</strong><span className="muted">{step.step_type}</span><Status value={step.status} />
            <span className="muted">Attempt count {step.retry_count ?? 0}</span></summary>
          {step.error_message && <p className="notice">{step.error_message}</p>}
          {step.output === null ? <p className="muted mt-2">No output recorded.</p> : <Json value={step.output} />}
        </details>)}
      </section>
    </>}</Data>
  </>;
}
