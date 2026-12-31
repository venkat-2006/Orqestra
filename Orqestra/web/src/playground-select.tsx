import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';

type Option = { value: string; label: string; detail?: string };
type Props = { label: string; value: string; options: Option[]; onChange: (value: string) => void };

export default function PlaygroundSelect({ label, value, options, onChange }: Props) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef({ text: '', time: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = Math.max(0, options.findIndex(option => option.value === value));

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  useEffect(() => {
    if (!open || !list.current) return;
    const option = list.current.children[active] as HTMLElement | undefined;
    if (!option) return;
    const menu = list.current;
    const top = option.offsetTop;
    if (top < menu.scrollTop) menu.scrollTop = top;
    else if (top + option.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = top + option.offsetHeight - menu.clientHeight;
  }, [active, open]);

  function choose(index: number) {
    if (options[index]) onChange(options[index].value);
    setOpen(false);
  }

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const { key } = event;
    if (key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    } else if (key === 'Tab') {
      setOpen(false);
    } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      event.preventDefault();
      setOpen(true);
      setActive(key === 'Home' ? 0 : key === 'End' ? options.length - 1 : !open ? selected :
        Math.max(0, Math.min(options.length - 1, active + (key === 'ArrowDown' ? 1 : -1))));
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (open) choose(active);
      else { setActive(selected); setOpen(true); }
    } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      search.current.text = now - search.current.time > 700 ? key : search.current.text + key;
      search.current.time = now;
      const match = options.findIndex(option => option.label.toLowerCase().startsWith(search.current.text.toLowerCase()));
      if (match !== -1) {
        event.preventDefault();
        setActive(match);
        setOpen(true);
      }
    }
  }

  return <div className="lab-select" ref={root}>
    <span className="lab-field-label" id={id + '-label'}>{label}</span>
    <button type="button" className="lab-select-trigger" role="combobox" aria-labelledby={id + '-label'}
      aria-expanded={open} aria-controls={open ? id + '-options' : undefined}
      aria-activedescendant={open ? id + '-option-' + active : undefined}
      onBlur={() => setOpen(false)} onKeyDown={keyDown}
      onClick={() => { setActive(selected); setOpen(!open); }}>
      <span>{options[selected]?.label}</span><ChevronDown size={17} aria-hidden="true"/>
    </button>
    {open && <div className="lab-select-options" id={id + '-options'} role="listbox" aria-labelledby={id + '-label'} ref={list}>
      {options.map((option, index) => <div key={option.value} id={id + '-option-' + index}
        role="option" aria-selected={option.value === value} data-active={index === active}
        onMouseDown={event => event.preventDefault()} onPointerMove={event => { if (event.pointerType === 'mouse') setActive(index); }} onClick={() => choose(index)}>
        <span className="lab-option-copy"><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
        {option.value === value && <Check size={16} aria-hidden="true"/>}
      </div>)}
    </div>}
  </div>;
}
