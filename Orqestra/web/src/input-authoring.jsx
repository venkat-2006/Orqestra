const names = /^[a-z][a-z0-9_]{0,31}$/;
const types = ['string', 'integer', 'boolean'];
const defaults = { string: '', integer: 0, boolean: false };

export function InputAuthoring({ fields, change, add, remove, canAdd, removeBlocked }) {
  const update = (index, field) => change(fields.map((value, current) => index === current ? field : value));
  return <details className="input-authoring">
    <summary><span>Input definitions</span><span className="muted">{fields.length} defined</span></summary>
    <p className="muted">Declare non-secret values for manual runs. The workflow-inputs root step makes them available to its dependents.</p>
    <div className="input-field-list">{fields.map((field, index) => {
      const nameError = !names.test(field.name) || Object.hasOwn(Object.prototype, field.name) ?
        'Start with a lowercase letter, then use lowercase letters, digits or underscores.' :
        fields.some((other, item) => index !== item && other.name === field.name) ? 'Choose a unique input name.' : '';
      const enabled = Object.hasOwn(field, 'default');
      const id = 'author-input-' + index;
      return <fieldset key={index} className="input-field">
        <legend>{field.name || 'Input ' + (index + 1)}</legend>
        <div className="input-field-controls">
          <label htmlFor={id}>Input name<input id={id} value={field.name} maxLength={32} aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? id + '-error' : undefined} onChange={e => update(index, { ...field, name: e.target.value })}/>
            {nameError && <small id={id + '-error'} className="input-error">{nameError}</small>}</label>
          <label>Type<select value={field.type} onChange={e => {
            const { default: _default, ...current } = field;
            update(index, { ...current, type: e.target.value });
          }}>{types.map(type => <option key={type}>{type}</option>)}</select></label>
          <label className="input-description">Description<input value={field.description ?? ''} maxLength={180}
            onChange={e => update(index, { ...field, description: e.target.value })}/></label>
        </div>
        <div className="input-field-options">
          <div className="input-toggles"><label className="inline-check"><input type="checkbox" checked={Boolean(field.required)}
            onChange={e => update(index, { ...field, required: e.target.checked })}/>Required</label>
          <label className="inline-check"><input type="checkbox" checked={enabled} onChange={e => {
            const { default: _default, ...current } = field;
            update(index, e.target.checked ? { ...current, default: defaults[field.type] } : current);
          }}/>Set default</label></div>
          {enabled && <label className="input-default">Default value{field.type === 'boolean' ? <select value={String(field.default)}
            onChange={e => update(index, { ...field, default: e.target.value === 'true' })}><option>false</option><option>true</option></select> :
            <input type={field.type === 'integer' ? 'number' : 'text'} step={field.type === 'integer' ? '1' : undefined}
              maxLength={1024} value={field.default ?? ''} onChange={e => update(index, { ...field,
                default: field.type === 'integer' && e.target.value !== '' ? Number(e.target.value) : e.target.value })}/>}</label>}
          <button className="button" type="button" disabled={removeBlocked && fields.length === 1}
            onClick={() => remove(index)} aria-label={'Remove ' + (field.name || 'input ' + (index + 1))}>Remove</button>
        </div>
      </fieldset>;
    })}</div>
    {removeBlocked && fields.length === 1 && <p className="muted">Disconnect steps that depend on the input reader before removing the last input.</p>}
    <button className="button mt-3" type="button" disabled={!canAdd} onClick={add}>Add input</button>
  </details>;
}
