import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { useConfirmation } from '../components/ConfirmDialog';
import type { KnowledgeCard, KnowledgeDraft } from '../domain/knowledge';
import type { Workspace } from '../domain/types';
import { t } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import { WikiHome } from './WikiHome';
import { WikiPageView, wikiError } from './WikiPageView';
import type { WikiHandoff, ReferenceItem, SourceCitation, WikiRecord, WikiRepository } from './wiki-types';
import './wiki.css';

type Screen = { kind: 'home' } | { kind: 'page'; importing?: boolean; material?: WikiHandoff; addition?:WikiHandoff; id?: string; blockId?: string; references?: WikiHandoff; instruction?: string; key: number };
interface Props {
  workspace: Workspace;
  cards: readonly KnowledgeCard[];
  repository: WikiRepository;
  active:boolean;onEditing:(editing:boolean)=>void;
  resumeId?: string;
  incoming?: WikiHandoff;
  onRemember: (id?: string) => void;
  flushRef: RefObject<(() => Promise<void>) | null>;
  trashVersion:number; onTrash:()=>void; onTrashChanged:()=>void;
  onExit: () => void;
  onChanged: () => void;
  onSaveCard: (draft: KnowledgeDraft) => Promise<void>;
  onOpenSource: (citation: SourceCitation) => Promise<boolean> | boolean;
}

export default function WikiWorkspace({ workspace, cards, repository, resumeId, incoming, active, onEditing, onRemember, flushRef, onExit, onChanged, onTrash, onTrashChanged, trashVersion, onSaveCard, onOpenSource }: Props) {
  useLocale();
  const [records, setRecords] = useState<WikiRecord[]>();
  const [screen, setScreen] = useState<Screen>(() => incoming || resumeId
    ? {kind:'page', id:incoming ? undefined : resumeId, material:incoming, key:0} : {kind:'home'});
  const handled=useRef(incoming);
  const editing=useRef(false);
  const reportEditing=(value:boolean)=>{editing.current=value;onEditing(value);};
  useLayoutEffect(()=>{
    if (!incoming || handled.current===incoming) return;
    handled.current=incoming;
    const continuing=editing.current && !incoming.separate;
    const key=++serial.current;
    setScreen(old=>{
      if (old.kind!=='page' || !continuing) return {kind:'page',material:incoming,key};
      const merge=(a:ReferenceItem[]=[],b:ReferenceItem[]=[])=>[...new Map([...a,...b].map(item=>[item.id,item])).values()];
      return {...old,material:{...old.material,materials:merge(old.material?.materials,incoming.materials),
        selected:merge(old.material?.selected,incoming.selected ?? incoming.materials)},addition:incoming};
    });
  },[incoming]);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const serial = useRef(0);
  const scroll = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const [navigating, setNavigating] = useState(false);
  const [pendingAI, setPendingAI] = useState(false);
  const [confirmAction, confirmation] = useConfirmation();

  useEffect(() => {
    let active = true;
    repository.list({ allowPartial: true }).then(list => {
      if (!active) return;
      setRecords(Array.isArray(list) ? list : list.records);
      setUnavailable(Array.isArray(list) ? [] : list.unavailable.map(item => item.id));
      setLoadError('');
    }).catch(failure => { if (active) setLoadError(wikiError(failure)); });
    return () => { active = false; };
  }, [repository, attempt, trashVersion]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [screen.kind, screen.kind === 'page' ? screen.key : undefined]);

  const transition = async (run: () => Promise<void> | void, leaveEntry = true) => {
    if (pending.current) return;
    pending.current = true;
    try {
      if (leaveEntry && pendingAI && !await confirmAction({
        title: t('离开当前条目？'), action: t('离开条目'), discard: true,
        children: t('未确认的 AI 草稿将被丢弃。'),
      })) return;
      setNavigating(true); setError('');
      await flushRef.current?.();
      await run();
    }
    catch (failure) { setError(wikiError(failure)); }
    finally { pending.current = false; setNavigating(false); }
  };
  const openEntry = (id: string, blockId?: string, material?: WikiHandoff, references?: WikiHandoff, instruction?: string) => void transition(() => {
    if (!records?.some(record => record.page.id === id)) throw new Error('知识库条目已不存在。');
    onRemember(id);
    setScreen({ kind: 'page', id, blockId, material, references, instruction, key: ++serial.current });
  });
  const showHome = () => void transition(() => { onRemember(undefined); setScreen({ kind: 'home' }); });
  const update = (record: WikiRecord) => {
    onChanged();
    setRecords(previous => [record, ...(previous ?? []).filter(item => item.page.id !== record.page.id)]);
    if (screen.kind === 'page' && !screen.id) {
      setScreen(current=>current.kind==='page' && current.key===screen.key?{ ...current, id: record.page.id }:current);
      onRemember(record.page.id);
    }
  };
  const discardNew = () => {
    onRemember(undefined);
    setScreen({kind:'home'});
    if (screen.kind==='page' && screen.material) onExit();
  };
  const deleteEntry = async (id:string, editedRevision?:()=>number|undefined) => {
    const record=records?.find(r=>r.page.id===id);
    if (!record || pending.current) return;
    const referring=records!.filter(r=>r.page.id!==id && r.links.some(link=>link.toPageId===id && link.status==='accepted'));
    if (!await confirmAction({
      title: t('将条目移入回收站？'), action: t('移入回收站'),
      children: <>
        <strong dir="auto">{record.page.title}</strong>
        {referring.length > 0 && <p>{t('有 {0} 个条目引用它，恢复后链接将重新可用。',[referring.length])}
          {' '}{referring.slice(0,3).map(r=>r.page.title).join(' · ')}</p>}
        {pendingAI && <p>{t('未确认的 AI 草稿将被丢弃。')}</p>}
      </>,
    })) return;
    void transition(async()=>{
      await repository.trash({id,expectedRevision:editedRevision?.() ?? record.page.revision});
      setRecords(previous=>previous?.filter(r=>r.page.id!==id));
      if (screen.kind==='page' && screen.id===id) {onRemember(undefined);setScreen({kind:'home'});}
      onTrashChanged();
    }, false);
  };
  const entry = screen.kind === 'page' && screen.id ? records?.find(record => record.page.id === screen.id) : undefined;
  // Keep an already open editor mounted if a refresh cannot read its head.
  // A cold open must never create a blank replacement for a missing entry.
  const article = screen.kind === 'page' && (!screen.id || entry || (editing.current && unavailable.includes(screen.id)));
  const warning = loadError || (unavailable.length ? t('有 {0} 个条目暂时无法读取。引用关系可能不完整，已暂停删除条目。', [unavailable.length]) : '');
  const onDelete = warning ? undefined : deleteEntry;
  return <section className="wiki-shell" data-testid="wiki-workspace" aria-label={t('个人知识库')}>
    {confirmation}
    <header className="wiki-topbar">
      <div className="wiki-topbar-nav">
        <button type="button" className="wiki-action" onClick={onExit} disabled={navigating}
          aria-label={t('返回阅读器')} title={t('返回阅读器')}><ArrowLeft size={17} /><span>{t('返回阅读器')}</span></button>
        <button type="button" className="wiki-nav-current" onClick={showHome} disabled={navigating}
          aria-label={t('个人知识库首页')}><BrandLogo size={37.5} />{t('个人知识库')}</button>
      </div>
      <button type="button" className="wiki-action" aria-label={t('回收站')} onClick={onTrash}><Trash2 size={16}/>{t('回收站')}</button>
    </header>
    <main className="wiki-scroll" ref={scroll}>
      {warning && <div className="wiki-column wiki-load-error" role="alert"><p>{warning}</p>
        <button type="button" className="wiki-action" onClick={() => setAttempt(value => value + 1)}>{t('重新加载')}</button>
      </div>}
      {error && <div className="wiki-column wiki-load-error" role="alert"><p>{error}</p></div>}
      {records && (article ? <WikiPageView key={screen.key} importing={screen.importing} entry={entry} blockId={screen.blockId} incoming={screen.material} addition={screen.addition} active={active} onEditing={reportEditing}
        onDelete={onDelete} onDiscard={discardNew} initialReferences={screen.references} initialInstruction={screen.instruction}
        pendingAI={pendingAI} onPendingAI={setPendingAI}
        onTarget={(id,references,instruction) => openEntry(id,undefined,screen.material && {...screen.material,aiEnabled:references.aiEnabled},references,instruction)}
        records={records} workspace={workspace} cards={cards} repository={repository} flushRef={flushRef} onSaveCard={onSaveCard}
        onStore={update} onOpenEntry={openEntry} onOpenCitation={citation => void transition(async () => {
          if (!await onOpenSource(citation)) throw new Error('来源暂不可用。请导入包含原始资料的完整备份。');
        }, false)} /> : <WikiHome onDelete={onDelete} records={records} onOpen={id=>openEntry(id)}
        onCreate={importing => setScreen({kind:'page', importing, key:++serial.current})} />)}
      {!records && !warning && <p className="wiki-column wiki-muted wiki-loading" role="status">{t('正在打开个人知识库…')}</p>}
    </main>
  </section>;
}
