import { useState } from 'react';
import { Data, Notice, displayDate, useData } from './components.jsx';

const scopes = [['workflow:read', 'Inspect workflow'], ['execution:trigger', 'Trigger runs'], ['execution:read', 'Read execution results']];

function OneTimeSecret({ value, dismiss }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState();
  return <section className="input-reference" aria-label="One-time secret">
    <p>Save this value in your application’s secret store. It disappears when you leave this page or dismiss it.</p>
    <textarea className="code-input" aria-label="One-time secret value" readOnly rows="2" value={value}/>
    <div className="flex gap-2">
      <button className="button" onClick={async () => {
        try { await navigator.clipboard.writeText(value); setCopied(true); }
        catch (failure) { setError(failure); }
      }}>{copied ? 'Copied' : 'Copy secret'}</button>
      <button className="button" onClick={dismiss}>Dismiss secret</button>
    </div>
    {error && <Notice error={error}/>}
  </section>;
}

export function DeveloperSettings({ api, vault, onVaultChange }) {
  const [refresh, setRefresh] = useState(0);
  const [secret, setSecret] = useState();
  const [error, setError] = useState();
  const [busy, setBusy] = useState(false);
  const [replacement, setReplacement] = useState(null);
  const workflows = useData(api, '/workflows');
  const keys = useData(api, '/api-keys', refresh);
  async function mutate(work) {
    setBusy(true);
    setError(undefined);
    setSecret(undefined);
    try { await work(); setRefresh(value => value + 1); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }
  return <>
    <section className="panel mt-5 grid gap-3" aria-labelledby="developer-keys">
      <h2 id="developer-keys">Developer API keys</h2>
      <p className="muted">Give an application only the permissions it needs for one workflow.</p>
      <Data state={workflows}>{items => items.length ? <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        void mutate(async () => {
          const created = await api('/api-keys', { method: 'POST', data: {
            name: data.get('name'), workflow_id: Number(data.get('workflow')),
            scopes: data.getAll('scope'), expires_in_days: Number(data.get('days'))
          } });
          form.reset();
          setSecret(created.key);
        });
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Key name<input name="name" required maxLength="80"/></label>
          <label>Workflow<select name="workflow">{items.map(workflow =>
            <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}</select></label>
          <label>Expires in days<input name="days" type="number" min="1" max="90" defaultValue="30" required/></label>
        </div>
        <fieldset><legend>Permissions</legend><div className="flex flex-wrap gap-3">{scopes.map(([value, label]) =>
          <label className="inline-check" key={value}><input type="checkbox" name="scope" value={value}
            defaultChecked={value === 'execution:trigger'}/>{label}</label>)}</div></fieldset>
        <div><button className="button primary" disabled={busy}>Create API key</button></div>
      </form> : <p>Create or import a workflow before creating a key. <a href="#workflows/new">New workflow</a></p>}</Data>
      {secret && <OneTimeSecret value={secret} dismiss={() => setSecret(undefined)}/>}
      <Data state={keys}>{({ keys: rows }) => rows.length ? <ul className="grid gap-2">{rows.map(key =>
        <li className="settings-row" key={key.id}><div><strong>{key.name}</strong>
          <p className="muted">Workflow {key.workflow_id} · {key.scopes.join(', ')}</p>
          <small>{key.revoked_at ? 'Revoked ' + displayDate(key.revoked_at) :
            'Expires ' + displayDate(key.expires_at) + ' · Last used ' + displayDate(key.last_used_at)}</small>
        </div>{!key.revoked_at && <button className="button danger" disabled={busy}
          onClick={() => { if (window.confirm('Revoke this API key?')) void mutate(() => api('/api-keys/' + key.id, { method: 'DELETE' })); }}>Revoke</button>}</li>
      )}</ul> : <p className="muted">No developer keys yet.</p>}</Data>
    </section>
    <section className="panel mt-5 grid gap-3" aria-labelledby="workflow-credentials">
      <h2 id="workflow-credentials">Workflow credentials</h2>
      <p className="muted">Store a bearer token for an allowlisted HTTPS origin. HTTP steps reference its ID and version.</p>
      <form key={replacement?.id ?? 'new'} className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const value = data.get('value');
        form.elements.value.value = '';
        void mutate(async () => {
          await api(replacement ? '/credentials/' + replacement.id : '/credentials', {
            method: replacement ? 'PUT' : 'POST',
            data: { name: data.get('name'), origin: data.get('origin'), value }
          });
          onVaultChange();
          setReplacement(null);
          form.reset();
        });
      }}>
        <div className="grid gap-3 sm:grid-cols-2"><label>Credential name<input name="name" defaultValue={replacement?.name}
          required maxLength="80"/></label><label>HTTPS origin<input name="origin" type="url" required maxLength="512"
          defaultValue={replacement?.origin} readOnly={Boolean(replacement)}/></label>
          <label>Bearer token<input name="value" type="password" required maxLength="4096" autoComplete="new-password"/></label></div>
        <div className="flex gap-2"><button className="button primary" disabled={busy}>
          {replacement ? 'Replace credential' : 'Save credential'}</button>
          {replacement && <button className="button" type="button" onClick={() => setReplacement(null)}>Cancel</button>}</div>
      </form>
      <Data state={vault}>{({ credentials }) => credentials.length ? <ul className="grid gap-2">{credentials.map(row =>
        <li className="settings-row" key={row.id}><div><strong>{row.name}</strong>
          <p className="muted">{row.origin} · Version {row.version}{row.revoked_at ? ' · Revoked' : ''}</p></div>
          {!row.revoked_at && <div className="flex flex-wrap gap-2"><button className="button" disabled={busy}
            onClick={() => setReplacement(row)}>Replace</button><button className="button danger" disabled={busy}
            onClick={() => { if (window.confirm('Revoke this credential?')) void mutate(async () => {
              await api('/credentials/' + row.id, { method: 'DELETE' });
              onVaultChange();
            }); }}>
            Revoke</button></div>}</li>)}</ul> : <p className="muted">No credentials yet.</p>}</Data>
    </section>
    {error && <Notice error={error}/>}
  </>;
}

export function WebhookSettings({ api, workflowId }) {
  const path = '/workflows/' + workflowId + '/webhook';
  const [refresh, setRefresh] = useState(0);
  const [secret, setSecret] = useState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState();
  const state = useData(api, path, refresh);
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState(false);
  const deliveries = useData(api, expanded ? path + '/deliveries' + (filter ? '?result=' + filter : '') : null, refresh);
  async function change(method) {
    setSecret(undefined);
    setError(undefined);
    setBusy(true);
    try {
      const result = await api(path, { method });
      setSecret(result?.secret);
      setRefresh(value => value + 1);
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }
  return <details className="panel mt-5" onToggle={event => setExpanded(event.currentTarget.open)}><summary>Signed webhook</summary>
    <Data state={state}>{({ webhook, delivery_enabled }) => <div className="grid gap-3 mt-3">
      <p className="muted">{delivery_enabled ? 'This instance accepts signed deliveries on its private ingress.' :
        'Delivery is disabled by this instance’s configuration.'}</p>
      {webhook && <p><code>/hooks/{webhook.id}</code> · Version {webhook.version}{webhook.revoked_at ? ' · Revoked' : ''}</p>}
      <div className="flex flex-wrap gap-2"><button type="button" className="button" disabled={busy}
        onClick={() => { if (!webhook || window.confirm('Issue a new secret and invalidate the previous one?')) void change('PUT'); }}>
        {webhook ? 'Rotate secret' : 'Create webhook'}</button>
        {webhook && !webhook.revoked_at && <button type="button" className="button danger" disabled={busy}
          onClick={() => { if (window.confirm('Revoke webhook delivery?')) void change('DELETE'); }}>Revoke webhook</button>}</div>
    </div>}</Data>
    {expanded && <section className="grid gap-3 mt-4">
      <h3>Recent deliveries</h3>
      <label>Delivery result<select value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="">All results</option>
        {['accepted','duplicate','stale_signature','invalid_signature','invalid_payload','delivery_conflict',
          'revoked','throttled','daily_quota','unavailable'].map(result =>
          <option key={result} value={result}>{result.replaceAll('_', ' ')}</option>)}
      </select></label>
      <Data state={deliveries}>{({ deliveries: rows }) => rows.length ? <ul className="grid gap-2">{rows.map(row =>
        <li key={row.event_id}><strong>{row.result.replaceAll('_', ' ')}</strong> · {displayDate(row.recorded_at)}
          {row.execution_id && <> · <a href={'#executions/' + row.execution_id}>Execution {row.execution_id}</a></>}</li>
      )}</ul> : <p className="muted">No matching delivery evidence.</p>}</Data>
    </section>}
    {secret && <OneTimeSecret value={secret} dismiss={() => setSecret(undefined)}/>}
    {error && <Notice error={error}/>}
  </details>;
}
