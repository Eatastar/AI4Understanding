import { useContext, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Star } from 'lucide-react';
import type { Annotation } from '../domain/types';
import { scopedStarRows } from '../knowledge/annotation-materials';
import { AnnotationActions } from './AnnotationActions';
import { t } from '../i18n/locale';

export function AnnotationStar({active,onToggle}:{active?:boolean;onToggle?:()=>void}) {
  const icon=<Star size={14} aria-hidden="true" fill={active?'currentColor':'none'}/>;
  if(!onToggle) return active?<span className="annotation-star" aria-label={t('已标记重点')} title={t('已标记重点')}>{icon}</span>:null;
  const label=t(active?'取消重点':'标记重点');
  return <button type="button" className="annotation-star" aria-label={label} title={label} aria-pressed={!!active}
    onClick={event=>{event.stopPropagation();onToggle();}}>{icon}</button>;
}

export function AnnotationStarScope({annotation,childId}:{annotation:Annotation;childId?:string}) {
  const actions = useContext(AnnotationActions);
  const id = useId(), panel = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const [open,setOpen] = useState(false);
  const scopes = useMemo(() => open ? [false,true].map(descendants => {
    const rows = scopedStarRows(annotation,childId,descendants);
    const marked = rows.filter(row => row.starred).length;
    return {descendants,marked,total:rows.length,all:marked > 0 && marked === rows.length};
  }) : [],[annotation,childId,open]);
  const label = t('批量标记重点');
  if (!actions?.setStars) return null;
  return <>
    <button type="button" ref={trigger} popoverTarget={id} className="annotation-star-scope"
      aria-label={label} title={label} aria-expanded={open}><Star size={14}/><ChevronDown size={10}/></button>
    <div ref={panel} id={id} popover="auto" className="annotation-star-options" role="group" aria-label={label}
      onToggle={e=>setOpen(e.newState==='open')} onKeyDown={e=>{
        if(e.key==='Escape') {e.preventDefault();e.stopPropagation();panel.current?.hidePopover();trigger.current?.focus();}
      }}>
      {scopes.map(({descendants,marked,total,all})=><button key={String(descendants)} type="button" disabled={!total}
        onClick={()=>{actions.setStars?.(annotation,childId,descendants,!all);panel.current?.hidePopover();trigger.current?.focus({preventScroll:true});}}>
        <span>{t(descendants ? (all?'取消本级及所有子批注的重点':'标记本级及所有子批注') : (all?'取消本级全部重点':'标记本级全部问答'))}</span>
        <small>{marked}/{total}</small>
      </button>)}
    </div>
  </>;
}

