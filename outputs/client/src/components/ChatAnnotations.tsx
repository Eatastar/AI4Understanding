import { AnnotationStar } from './AnnotationStar';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ChevronDown, ChevronRight, History, ListTree, MessageSquareQuote, Trash2, X } from 'lucide-react';
import type { AnnotationReference, Conversation } from '../domain/types';
import { RESEARCH_REFERENCE_LIMIT, type InquirySource } from '../domain/inquiry';
import { annotationReferenceBranches, annotationReferenceChoices, annotationSnapshotKey, annotationSourceLabel, captureAnnotationReferences, checkChatReferenceBudget, choiceContent, formatAnnotationReference, searchAnnotationReferenceBranches, type AnnotationChoice, type AnnotationReferenceBranch } from '../domain/chat-references';
import { answerRevisionId } from '../domain/answer-revisions';
import { textPreview } from '../domain/text-preview';
import { readReaderOptions } from '../adapters/reader-policy';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { t } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import { MathMarkdown } from './MathMarkdown';
import './chat-annotations.css';

export function ChatAnnotationPicker({ conversation, selected, focusReference, selectedDocuments = [], researchSources, selectedResearch = [], onApply, onClose }: {
  conversation: Conversation; selected: AnnotationReference[]; focusReference?:string; selectedDocuments?: string[]; researchSources?: InquirySource[]; selectedResearch?: string[];
  onApply: (references: AnnotationReference[], documents: string[], sources: string[]) => void; onClose: () => void;
}) {
  useLocale();
  const [source]=useState(conversation);
  const sourcesForTree=useMemo(()=>[source], [source]);
  const [available]=useState(()=>annotationReferenceChoices(source.annotations));
  const [initial]=useState(()=>{
    const byId=new Map(available.map(choice=>[choice.id,choice]));
    return new Map(selected.map(ref=>{
      const id=ref.turnId ?? ref.subAnnotation?.id ?? ref.annotationId;
      const key=annotationSnapshotKey(ref), current=byId.get(id), value=current && choiceContent(current);
      return [value && !current?.unavailable && (!ref.answerRevisionId || answerRevisionId(value.kind,value.question,value.answer)===ref.answerRevisionId) ? id : key,ref];
    }));
  });
  const [ids,setIds]=useState<Set<string>>(()=>new Set(initial.keys())), [error,setError]=useState('');
  const [documents,setDocuments]=useState(selectedDocuments), [sources,setSources]=useState(selectedResearch);
  const files=source.documents, hasSources=Boolean(source.projectId || files?.length || researchSources?.length);
  const availableIds=useMemo(()=>new Set(available.map(item=>item.id)),[available]);
  function apply() {
    try {
      const fresh=[...ids].filter(id=>!initial.has(id));
      const captured=captureAnnotationReferences(source,fresh,available);
      const refs=new Map(fresh.map((id,i)=>[id,captured[i]]));
      const picked=[...ids].map(id=>(initial.get(id) ?? refs.get(id))!);
      if (picked.length) checkChatReferenceBudget([{role:'user',content:picked.map(formatAnnotationReference).join('\n\n')}],readReaderOptions().inputCap);
      onApply(picked,documents,sources);
    } catch (e) {setError(e instanceof Error ? e.message : '引用资料不可用。');}
  }
  return <MaterialPickerDialog title={t(hasSources?'引用资料':'引用批注到聊天')} onClose={onClose} action={t(hasSources?'引用所选资料':'引用所选批注')} onApply={apply}
    error={error} selectedCount={ids.size + documents.length + sources.length}
    onClear={()=>{setIds(new Set());setDocuments([]);setSources([]);setError('');}}>
      {!!files?.length && <ReferenceSection title={t('原文文件')} selected={documents.length} total={files.length} className="chat-project-documents">
        {files.map(file => <label key={file.id}>
          <input type="checkbox" checked={documents.includes(file.id)} onChange={event => {
            const checked = event.target.checked;
            setDocuments(previous => checked ? [...previous, file.id] : previous.filter(id => id !== file.id));
          }} />
          <span className="chat-reference-title" title={file.name}>{file.name}</span>
        </label>)}
      </ReferenceSection>}
      {!!researchSources?.length && <ReferenceSection title={t('在线资料（摘要或摘录）')} selected={sources.length} total={researchSources.length}
        className="chat-project-documents chat-research-sources" initiallyOpen={false}>
        {researchSources.map(source => <label key={source.id}>
          <input type="checkbox" checked={sources.includes(source.id)} disabled={sources.length >= RESEARCH_REFERENCE_LIMIT && !sources.includes(source.id)} onChange={event => {
            const checked = event.currentTarget.checked;
            setSources(previous => checked ? [...previous, source.id] : previous.filter(id => id !== source.id));
          }} />
          <span><strong className="chat-reference-title" title={source.title}>{source.title}</strong><small>{source.provider}{source.excerpt ? '' : ' · ' + t('仅有书目信息')}</small></span>
        </label>)}
      </ReferenceSection>}
      <AnnotationSelectionTree choices={available} ids={ids} setIds={setIds} sources={sourcesForTree}
        startId={focusReference ? [...initial].find(([,ref])=>annotationSnapshotKey(ref)===focusReference)?.[0] : undefined} sourceLabel={choice=>annotationSourceLabel(source,choice.annotation)} />
      {[...initial].filter(([id])=>!availableIds.has(id)).map(([id,ref],i)=>{
        const value=ref.subAnnotation ?? ref;
        return <MaterialPreviewRow key={id} title={value.question || value.note || ref.quote} source={t('已选快照')+' · '+ref.label}
          content={formatAnnotationReference(ref,i)} checked={ids.has(id)} onChange={checked=>setIds(prev=>checkedIds(prev,[id],checked))}/>;
      })}
  </MaterialPickerDialog>;
}

export function MaterialPickerDialog({title,onClose,action,onApply,selectedCount,onClear,footerOption,error,children}:{
  title:string; onClose:()=>void; action:string; onApply:()=>void; selectedCount:number; onClear:()=>void;
  footerOption?:ReactNode; error?:string; children:ReactNode;
}) {
  const dialog=useRef<HTMLDialogElement>(null), label=useId();
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog ref={dialog} className="settings-dialog chat-annotation-picker" aria-labelledby={label} onCancel={event=>{event.preventDefault();onClose();}}>
    <header className="dialog-header"><h2 id={label}>{title}</h2><button type="button" className="icon-button" aria-label={t('关闭批注选择')} onClick={onClose}><X size={19}/></button></header>
    <div className="chat-annotation-picker-body">{children}</div>
    {error && <p className="recovery-message" role="alert">{t(error)}</p>}
    <footer className="chat-annotation-picker-actions"><div className="chat-annotation-picked"><span aria-live="polite">{t('已选 {0} 项资料',[selectedCount])}</span>
        <button type="button" className="picker-clear" disabled={!selectedCount} onClick={onClear}>{t('清空选择')}</button></div>
      {footerOption}
      <div className="chat-annotation-confirm"><button type="button" className="secondary-button" onClick={onClose}>{t('取消')}</button>
        <button type="button" className="primary-button" {...confirmShortcut} onClick={onApply}>{action}</button></div></footer>
  </dialog>;
}

// Reveal the start of a newly opened answer without scrolling past its question.
function revealPreview(button: HTMLButtonElement) {
  requestAnimationFrame(() => {
    const body = button.closest<HTMLElement>('.chat-annotation-picker-body');
    const preview = button.ownerDocument.getElementById(button.getAttribute('aria-controls') ?? '');
    if (!body || !preview || !body.contains(preview)) return;
    const bounds = body.getBoundingClientRect(), answer = preview.getBoundingClientRect();
    const tools = button.closest('.chat-annotation-section')?.querySelector('.chat-annotation-tools');
    const top = Math.max(bounds.top, tools?.getBoundingClientRect().bottom ?? bounds.top);
    const end = Math.min(answer.bottom, answer.top + Math.min(180,bounds.height/2));
    const shift = Math.min(end-bounds.bottom, button.getBoundingClientRect().top-top);
    if (shift > 0) body.scrollTop += shift;
  });
}

export function MaterialPreviewRow({title,source,content,checked,onChange,actions,starred}: {
  title:string; source:string; content:string; checked:boolean; onChange:(checked:boolean)=>void; actions?:ReactNode; starred?:boolean;
}) {
  const [open,setOpen] = useState(false), id=useId();
  const summary = textPreview(title.trim(), 240).replace(/\s+/gu, ' ');
  return <div className="picker-material-row">
    <input type="checkbox" checked={checked} aria-label={summary} onChange={e=>onChange(e.currentTarget.checked)}/>
    <button type="button" className="picker-material-title" aria-expanded={open} aria-controls={open?id:undefined}
      title={summary} onClick={event=>{setOpen(!open);if (!open) revealPreview(event.currentTarget);}}><AnnotationStar active={starred}/><span>{summary}</span></button>
    {open && <div className="annotation-row-preview" id={id}>
      <small className="annotation-preview-source">{source}</small>
      <MathMarkdown referencePreview>{content}</MathMarkdown>{actions}
    </div>}
  </div>;
}

export function checkedIds(previous:ReadonlySet<string>,keys:readonly string[],checked:boolean) {
  const next=new Set(previous);
  for (const id of keys) {if (checked) next.add(id);else next.delete(id);}
  return next;
}

function flatten(roots:readonly AnnotationReferenceBranch[]) {
  const nodes=[...roots];
  for (let i=0;i<nodes.length;i++) for (const child of nodes[i].children) nodes.push(child);
  return nodes;
}

export function AnnotationSelectionTree({choices, ids, setIds, sources, startId, sourceLabel, filter}: {
  choices: AnnotationChoice[]; ids: ReadonlySet<string>; setIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  sources: Conversation[]; startId?: string; sourceLabel: (row: AnnotationChoice) => string;
  filter?: {query:string; onlyStarred:boolean};
}) {
  const roots = useMemo(() => annotationReferenceBranches(choices, sources), [choices, sources]);
  const rows = useMemo(() => flatten(roots), [roots]);
  const byId = useMemo(() => new Map(rows.map(row => [row.id, row])), [rows]);
  const [origin] = useState(() => startId && byId.has(startId) ? startId : [...ids].find(id => byId.has(id)));
  const [expanded, setExpanded] = useState(() => {
    const open = new Set<string>();
    for (const id of ids) {
      let parent = byId.get(id)?.parentId;
      while (parent && !open.has(parent)) { open.add(parent); parent = byId.get(parent)?.parentId; }
    }
    if (origin && byId.get(origin)?.children.length) open.add(origin);
    return open;
  });
  const [previews, setPreviews] = useState(new Set<string>());
  const [localQuery, setQuery] = useState(''), [searchClosed, setSearchClosed] = useState(new Set<string>());
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!origin) return;
    const frame = requestAnimationFrame(() => {
      const row = list.current?.querySelector<HTMLElement>('[data-origin]');
      const body = row?.closest<HTMLElement>('.chat-annotation-picker-body');
      if (!row || !body) return;
      const bounds = body.getBoundingClientRect(), target = row.getBoundingClientRect();
      const head = list.current?.previousElementSibling?.getBoundingClientRect().height ?? 0;
      if (target.top < bounds.top + head || target.bottom > bounds.bottom) {
        body.scrollTop += target.top - bounds.top - (bounds.height + head - target.height) / 2;
      }
      row.querySelector<HTMLButtonElement>('.annotation-row-title')?.focus({preventScroll:true});
    });
    return () => cancelAnimationFrame(frame);
  }, [origin]);

  const [localStarred,setOnlyStarred]=useState(false);
  const query=filter?.query ?? localQuery, onlyStarred=filter?.onlyStarred ?? localStarred;
  useEffect(()=>setSearchClosed(new Set()),[query,onlyStarred]);
  const filtered = useMemo(() => searchAnnotationReferenceBranches(roots, query,onlyStarred), [roots, query,onlyStarred]);
  const visibleRows=useMemo(()=>onlyStarred?flatten(filtered):rows,[onlyStarred,filtered,rows]);
  const visibleById=useMemo(()=>onlyStarred?new Map(visibleRows.map(row=>[row.id,row])):byId,[onlyStarred,visibleRows,byId]);
  const searching = !!query.trim() || onlyStarred;
  const branches = useMemo(() => rows.filter(row => row.children.length).map(row => row.id), [rows]);
  const selectedInBranch = useMemo(() => {
    const full = new Set<string>();
    for (let i = visibleRows.length - 1; i >= 0; i--) {
      const row = visibleRows[i];
      if ((row.unavailable || ids.has(row.id)) && row.children.every(child => full.has(child.id))) full.add(row.id);
    }
    return full;
  }, [visibleRows, ids]);
  const tree: ReferenceTreeControls = {
    ids, previews, origin, sourceLabel, byId:visibleById, selectedInBranch,
    open: id => searching ? !searchClosed.has(id) : expanded.has(id),
    toggle: id => setIds(prev => checkedIds(prev, [id], !prev.has(id))),
    togglePreview: id => setPreviews(prev => checkedIds(prev, [id], !prev.has(id))),
    toggleBranch: id => (searching ? setSearchClosed : setExpanded)(prev => checkedIds(prev, [id], !prev.has(id))),
    selectBranch: id => {
      const members = flatten([visibleById.get(id)!]).filter(row => !row.unavailable).map(row => row.id);
      setIds(prev => checkedIds(prev, members, !members.every(key => prev.has(key))));
    },
  };
  function expandAll() {
    setExpanded(new Set(branches));
    setSearchClosed(new Set());
  }
  function collapseAll() {
    setExpanded(new Set());
    setSearchClosed(new Set(branches));
    setPreviews(new Set());
  }
  const total = choices.filter(row => !row.unavailable);
  return <ReferenceSection title={t('批注')} selected={total.filter(row => ids.has(row.id)).length} total={total.length} className="chat-annotation-section">
    <div className="chat-annotation-tools">
      {!filter && <><input type="search" className="chat-annotation-search" aria-label={t('搜索批注内容')} placeholder={t('搜索批注内容')} value={query}
        onChange={e => { setQuery(e.target.value); }} />
      <button type="button" aria-pressed={onlyStarred} onClick={()=>{setOnlyStarred(!onlyStarred);}}>{t('仅看重点')}</button></>}
      <button type="button" disabled={!branches.length} onClick={expandAll}>{t('全部展开')}</button>
      <button type="button" disabled={!previews.size && !branches.length} onClick={collapseAll}>{t('全部折叠')}</button>
    </div>
    <ul className="chat-annotation-list" ref={list}>
      {filtered.map(branch => <AnnotationReferenceItem key={branch.id} branch={branch} tree={tree} depth={0}/>)}
    </ul>
    {!filtered.length && <p className="chat-annotation-empty">{t(choices.length ? '没有匹配的批注。' : '还没有已保存的批注，可先在原文中提问或写笔记。')}</p>}
  </ReferenceSection>;
}


export function ReferenceSection({ title, selected, total, className, initiallyOpen = true, children }: {
  title: string; selected: number; total: number; className: string; initiallyOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return <details className={'chat-reference-section ' + className} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><ChevronDown size={15} aria-hidden="true" /><strong>{title}</strong><small>{selected} / {total}</small></summary>
    {open && <div className="chat-reference-section-body" role="group" aria-label={title}>{children}</div>}
  </details>;
}

interface ReferenceTreeControls {
  ids: ReadonlySet<string>;
  previews: ReadonlySet<string>;
  selectedInBranch: ReadonlySet<string>;
  byId: ReadonlyMap<string, AnnotationReferenceBranch>;
  origin?: string;
  sourceLabel: (choice: AnnotationChoice) => string;
  open: (id: string) => boolean;
  toggle: (id: string) => void;
  togglePreview: (id: string) => void;
  toggleBranch: (id: string) => void;
  selectBranch: (id: string) => void;
}

function AnnotationReferenceItem({ branch, tree, depth }: { branch: AnnotationReferenceBranch; tree: ReferenceTreeControls; depth: number }) {
  const controlId = useId();
  const {id, children} = branch, value = choiceContent(branch);
  const title = (value.kind === 'note' ? value.answer : value.question).trim()
    || branch.child?.quotedText || branch.annotation.quote || t('仅显示下级');
  const summary = textPreview(title, 240).replace(/\s+/gu, ' ');
  const open = !!children.length && tree.open(id), preview = tree.previews.has(id);
  const hasBranch = !!tree.byId.get(id)?.children.length, full = tree.selectedInBranch.has(id);
  const disclosure = t(open ? '收起子批注' : '展开子批注'), branchAction = t(full ? '取消整支' : '选择整支');
  const source = preview ? tree.sourceLabel(branch) : '';
  return <li className="chat-annotation-branch" data-reference-id={id} style={{'--branch-depth':Math.min(depth, 5)} as CSSProperties}>
    <div className="chat-annotation-row" data-origin={id === tree.origin || undefined}>
      {children.length > 0 && <button type="button" className="annotation-tree-disclosure" onClick={() => tree.toggleBranch(id)}
        aria-expanded={open} aria-controls={open ? controlId+'-children' : undefined} aria-label={disclosure+' · '+summary} title={disclosure}>
        <ChevronRight size={14} aria-hidden="true"/>
      </button>}
      <input className="annotation-row-check" type="checkbox" checked={tree.ids.has(id)} disabled={branch.unavailable}
        onChange={() => tree.toggle(id)} aria-label={t('选择批注：{0}', [summary])}/>
      {branch.unavailable ? <span className="annotation-row-title" title={t('仅显示下级')}>{summary}</span>
        : <button type="button" className="annotation-row-title" aria-expanded={preview} aria-controls={preview ? controlId+'-preview' : undefined}
          title={summary} onClick={event => {
            tree.togglePreview(id);
            if (!preview) revealPreview(event.currentTarget);
          }}>
          {branch.revision && <History size={13} role="img" aria-label={t('历史版本')}><title>{t('历史版本')}</title></History>}
          <AnnotationStar active={(branch.turn ?? branch.child ?? branch.annotation).starred}/><span>{summary}</span>
        </button>}
      {hasBranch && <button type="button" className="branch-select" onClick={() => tree.selectBranch(id)} aria-pressed={full}
        aria-label={branchAction+' · '+summary} title={branchAction}><ListTree size={15} aria-hidden="true"/></button>}
    </div>
    {preview && <div className="annotation-row-preview" id={controlId+'-preview'}>
      {source && source !== 'AI 回答' && <small className="annotation-preview-source">{source}</small>}
      <MathMarkdown referencePreview>{value.kind === 'note' ? value.answer : [value.question,value.answer].filter(Boolean).join('\n\n')}</MathMarkdown>
    </div>}
    {open && <ul className="chat-annotation-children" id={controlId+'-children'}>
      {children.map(child => <AnnotationReferenceItem key={child.id} branch={child} tree={tree} depth={depth+1}/>)}
    </ul>}
  </li>;
}


export function ChatAnnotationReferences({ references }: { references: AnnotationReference[] }) {
  useLocale(); const [open, setOpen] = useState(false);
  return <details className="chat-annotation-references" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><MessageSquareQuote size={13} />{t('主动引用 {0} 条批注', [references.length])}<ChevronDown className="chat-annotation-disclosure" size={13} aria-hidden="true" /></summary>
    {open && <div>{references.map((reference,index)=><article key={annotationSnapshotKey(reference)}>
      <MathMarkdown>{formatAnnotationReference(reference,index)}</MathMarkdown>
    </article>)}</div>}
  </details>;
}

export function DeleteChatTurnDialog({ question, annotationCount, referenceCount, disabled, onClose, onDelete }: { question: string; annotationCount: number; referenceCount: number; disabled: boolean; onClose: () => void; onDelete: () => Promise<void> }) {
  useLocale(); const dialog = useRef<HTMLDialogElement>(null), [working, setWorking] = useState(false), [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const busy = disabled || working;
  return <dialog ref={dialog} className="settings-dialog chat-turn-delete-dialog" aria-labelledby="chat-turn-delete-title" onCancel={event => { event.preventDefault(); if (!working) onClose(); }}>
    <header className="dialog-header"><h2 id="chat-turn-delete-title">{t('删除本轮对话？')}</h2><button type="button" className="icon-button" aria-label={t('关闭删除确认')} disabled={working} onClick={onClose}><X size={19} /></button></header>
    <blockquote>{question.slice(0, 500)}</blockquote><p>{t('将删除本轮问题、回答及所有回答版本，之后的提问不再引用这一轮。此操作不进入回收站。')}</p>
    {annotationCount > 0 && <p>{t('这轮回答上的 {0} 条批注也会删除，PDF 原文上的批注保留。', [annotationCount])}</p>}
    {referenceCount > 0 && <p>{t('后续聊天中对本轮内容的文字和批注引用也会移除。')}</p>}
    <p className="trash-backup-note">{t('以前的自动备份和导出备份仍可能保留这些内容。')}</p>
    {error && <p role="alert" className="recovery-message">{t(error)}</p>}
    <footer className="chat-annotation-picker-actions"><button type="button" className="secondary-button" disabled={working} onClick={onClose}>{t('取消')}</button><button type="button" className="danger-button" {...confirmShortcut} disabled={busy} onClick={() => { setWorking(true); setError(''); void onDelete().catch(failure => { setError(failure instanceof Error ? failure.message : '操作未完成，请重试。'); setWorking(false); }); }}><Trash2 size={14} />{t(working ? '正在删除…' : '确认删除本轮')}</button></footer>
  </dialog>;
}
