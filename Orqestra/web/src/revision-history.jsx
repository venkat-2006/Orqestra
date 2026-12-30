import { lazy, Suspense, useState } from 'react';
import { stringify } from 'yaml';
import { Data, displayDate, Notice, useData } from './components.jsx';
import { arrange } from './graph.mjs';
import { workflowChanges } from './workflow-changes.mjs';

const Flow = lazy(() => import('./flow'));
const sources = { baseline: 'Migration baseline', created: 'Created', edited: 'Edited', restored: 'Restored' };

function RevisionGraph({ title, definition, states }) {
  const { steps, editor_layout } = definition.config;
  try { arrange(steps); } catch { return <Notice>The recorded graph cannot be displayed.</Notice>; }
  return <div>
    <h3>{title}</h3>
    <Suspense fallback={<Notice>Loading graph…</Notice>}>
      <Flow steps={steps} trigger={definition.trigger_type} states={states}
        editable={false} compact layoutPoints={editor_layout}/>
    </Suspense>
  </div>;
}

export function RevisionHistory({ api, id, saved, busy, dirty, onRestore }) {
  const [pages, setPages] = useState([]);
  const [number, setNumber] = useState(null);
  const [display, setDisplay] = useState('graph');
  const [confirm, setConfirm] = useState(false);
  const before = pages.at(-1);
  const path = '/workflows/' + id + '/revisions';
  const history = useData(api, before ? path + '?before=' + before : path, saved.revision);
  const selected = useData(api, number ? path + '/' + number : null, saved.revision);
  const revision = selected.data;
  const historical = revision?.definition;
  const current = { name: saved.name, trigger_type: saved.trigger_type, cron_expression: saved.cron_expression,
    schedule_enabled: saved.trigger_type === 'cron' ? saved.schedule_enabled : null, config: saved.config };
  const comparable = historical && Array.isArray(historical.config.steps) && historical.config.steps.every(step => step && typeof step.id === 'string');
  const changes = comparable ? workflowChanges(historical, current) : [];
  const states = Object.fromEntries(changes.filter(change => ['Added', 'Removed', 'Configuration', 'Dependencies'].includes(change.kind))
    .map(change => [change.label, change.kind.toLowerCase()]));
  const format = display === 'yaml' ? value => stringify(value) : value => JSON.stringify(value, null, 2);
  return <section className="panel revision-history" id="workflow-history" aria-labelledby="workflow-history-heading">
    <div className="workflow-review-intro">
      <h2 id="workflow-history-heading">Revision history</h2>
      <p className="muted">Compare a recorded definition with the current saved version. Canvas positions affect the editor only.</p>
    </div>
    <Data state={history}>{({ revisions, next_before }) => <>
      <div className="revision-controls"><label>Recorded revision<select value={number ?? ''} onChange={event => {
        setNumber(event.target.value ? Number(event.target.value) : null); setConfirm(false);
      }}>
        <option value="">Choose a revision</option>
        {revisions.map(item => <option key={item.number} value={item.number}>
          #{item.number} · {sources[item.source]}{item.restored_from ? ' from #' + item.restored_from : ''} · {displayDate(item.recorded_at)}
        </option>)}
      </select></label>
      {revision && <label>Comparison view<select value={display} onChange={event => setDisplay(event.target.value)}>
        <option value="graph">Graph</option><option value="json">JSON</option><option value="yaml">YAML</option>
      </select></label>}</div>
      {(pages.length > 0 || next_before) && <div className="flex flex-wrap gap-2 mt-3">
        <button type="button" className="button" disabled={!pages.length} onClick={() => {
          setPages(pages.slice(0, -1)); setNumber(null); setConfirm(false);
        }}>Newer revisions</button>
        <button type="button" className="button" disabled={!next_before} onClick={() => {
          setPages([...pages, next_before]); setNumber(null); setConfirm(false);
        }}>Older revisions</button>
      </div>}
    </>}</Data>
    {number && <Data state={selected}>{() => <>
      {comparable && <ul className="revision-changes">
        {changes.length ? changes.map(({ kind, label, detail }) => <li key={kind + label}><strong>{kind}</strong> {label}{detail && ' · ' + detail}</li>) :
          <li>These saved definitions match.</li>}
      </ul>}
      {display === 'graph' ? comparable && <div className="revision-columns">
        <RevisionGraph key={'previous-' + number} title={'Revision #' + number} definition={historical} states={states}/>
        <RevisionGraph key={saved.revision} title="Current revision" definition={current} states={states}/>
      </div> : <div className="revision-columns">
        <div><h3>Revision #{number}</h3><pre className="json" tabIndex={0}>{format(historical)}</pre></div>
        <div><h3>Current revision</h3><pre className="json" tabIndex={0}>{format(current)}</pre></div>
      </div>}
      {confirm ? <div className="mt-3">
        <p>Restore revision #{number} as a new saved revision? Cron schedules restored this way start paused.</p>
        <div className="flex flex-wrap gap-2 mt-2">
          <button type="button" className="button primary" disabled={busy || dirty} onClick={() => {
            setConfirm(false); onRestore(number);
          }}>Confirm restore</button>
          <button type="button" className="button" onClick={() => setConfirm(false)}>Cancel</button>
        </div>
      </div> : <button type="button" className="button revision-restore" disabled={busy || dirty} onClick={() => setConfirm(true)}>Restore this revision</button>}
      {dirty && <p className="muted">Save or discard your draft before restoring a revision.</p>}
    </>}</Data>}
  </section>;
}
