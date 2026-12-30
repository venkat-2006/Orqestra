import { siteOnly, sitePath } from './site-path.mjs';
import { useState } from 'react';
import { ArrowRight, GitMerge, Search } from 'lucide-react';
import { stringify } from 'yaml';
import { catalog, workflowDocument } from './catalog.mjs';
import { downloadFile } from './components.jsx';
import { Code } from './identity';
import { arrange } from './graph.mjs';
import './public.css';

function Miniature({ item }) {
  const layers = arrange(item.steps);
  const position = new Map(layers.flatMap((layer,column)=>layer.map((step,row)=>[
    step.id,[24+column*73,36+(row-(layer.length-1)/2)*24]
  ])));
  return <svg className="template-diagram" viewBox="0 0 270 72" role="img" aria-label={item.steps.map(step=>step.id).join(', ')}>
    {item.steps.flatMap(target=>(target.depends_on||[]).map(source=>{
      const [x,y]=position.get(source);
      const [toX,toY]=position.get(target.id);
      return <path key={source+'-'+target.id} d={`M${x+22} ${y} C${x+40} ${y} ${toX-40} ${toY} ${toX-22} ${toY}`}/>;
    }))}
    {item.steps.map(step=>{
      const [x,y]=position.get(step.id);
      return <g key={step.id} transform={`translate(${x} ${y})`}><rect x="-22" y="-9" width="44" height="18" rx="3"/>
        <text textAnchor="middle" dy="3">{step.type}</text></g>;
    })}
  </svg>;
}

export function Templates({ inside = false }) {
  const [search,setSearch] = useState('');
  const [category,setCategory] = useState('All');
  const [current,setCurrent] = useState();
  const categories = ['All',...new Set(catalog.map(item=>item.category))];
  const filtered = catalog.filter(item=>(category==='All'||item.category===category)&&
    [item.name,item.description,item.category].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  function save(item,type) {
    const value = workflowDocument(item);
    downloadFile(type === 'json' ? JSON.stringify(value,null,2) : stringify(value), item.id + '.' + type,
      type === 'json' ? 'application/json' : 'application/yaml');
  }
  return <div className={inside?'template-gallery':'wrap public-page template-gallery'}>
    <header className="page-intro"><span className="eyebrow">Workflow library</span><h1>Start with a template.</h1>
      <p>Import portable workflow definitions, or try their simulated execution before you use them in a workspace.</p></header>
    <div className="catalog-controls"><label><Search size={16}/> <input className="public-field" placeholder="Search templates"
      aria-label="Search templates" value={search} onChange={event=>setSearch(event.target.value)}/></label>
      <div className="public-tabs" role="group" aria-label="Filter templates">{categories.map(label=><button key={label}
        aria-pressed={category===label} onClick={()=>setCategory(label)}>{label}</button>)}</div></div>
    {filtered.length ? <div className="catalog-grid">{filtered.map(item=><article className="panel-public template" key={item.id}>
      <div className="template-top"><span className="console-icon"><GitMerge size={19}/></span><span>{item.category} · {item.difficulty}</span></div>
      <h2>{item.name}</h2><p>{item.description}</p>
      <Miniature item={item}/>
      <p className="template-output"><strong>Expected output</strong> {item.output}</p>
      {item.requirements&&<p className="template-requirements">{item.requirements}</p>}
      <div className="template-actions">
        <button className="p-button ghost" onClick={()=>setCurrent(current===item.id?undefined:item.id)} aria-expanded={current===item.id}>Preview</button>
        <a className="p-button ghost" href={sitePath('/playground/?workflow=')+item.id}>Try <ArrowRight size={13}/></a>
        {(inside || !siteOnly) && <a className="p-button primary" href={(inside?'':'/dashboard/')+'#workflows/new?template='+item.id}>Use template</a>}
      </div>
      {current===item.id&&<div className="template-preview">
        <div className="public-tabs"><button onClick={()=>save(item,'json')}>Export JSON</button><button onClick={()=>save(item,'yaml')}>Export YAML</button></div>
        <Code title="Workflow definition" value={JSON.stringify(workflowDocument(item),null,2)}/>
      </div>}
    </article>)}</div> : <p className="empty-public" role="status">No templates match your search. Try another term or category.</p>}
  </div>;
}
export default Templates;
