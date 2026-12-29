import { useMemo, useState } from 'react';
import { Code } from './identity';

function EvidenceNode({ name, value, depth = 0 }) {
  const [open, setOpen] = useState(false);
  if (value === null || typeof value !== 'object') {
    return <div className="evidence-line"><strong>{name}</strong><code>{JSON.stringify(value)}</code></div>;
  }
  const children = Object.entries(value);
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{name} <span className="muted">{Array.isArray(value) ? 'array' : 'object'} · {children.length}</span></summary>
    {open && <div className="evidence-branch">{depth >= 8 ? <p>See the raw output for nested values.</p> :
      children.slice(0,40).map(([key,entry])=><EvidenceNode key={key} name={key} value={entry} depth={depth+1}/>)}
      {children.length>40&&<p className="muted">Showing 40 entries. The raw output contains every entry.</p>}
    </div>}
  </details>;
}

export function OutputEvidence({ value }) {
  const [raw,setRaw] = useState(false);
  const [query,setQuery] = useState('');
  const filtered = useMemo(()=>{
    const term = query.trim().toLowerCase();
    if (!term || value===null || typeof value!=='object') return null;
    return Object.entries(value).filter(([key,entry])=>key.toLowerCase().includes(term) ||
      JSON.stringify(entry).toLowerCase().includes(term)).slice(0,40);
  },[value,query]);
  return <section className="output-evidence" aria-label="Persisted step output">
    <div className="evidence-tools">
      <button type="button" className="button" aria-pressed={raw} onClick={()=>setRaw(!raw)}>{raw?'Show tree':'Show raw JSON'}</button>
      {!raw && value!==null && typeof value==='object' && <input aria-label="Search output" value={query}
        placeholder="Search output" maxLength="80" onChange={event=>setQuery(event.target.value)}/>}
    </div>
    {raw ? <Code title="Persisted output" value={JSON.stringify(value,null,2)}/> :
      filtered ? filtered.length ? <div className="evidence-tree">{filtered.map(([key,entry])=>
        <EvidenceNode key={key} name={key} value={entry}/>)}</div> : <p role="status">No matching entries.</p> :
        <div className="evidence-tree"><EvidenceNode name="Output" value={value}/></div>}
  </section>;
}
