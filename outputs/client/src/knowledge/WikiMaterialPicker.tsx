import { BookOpenText, Search, Star } from 'lucide-react';
import { NativeSelect } from '../components/NativeSelect';
import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react';
import { KnowledgeCardEditor } from '../components/KnowledgeBase';
import type { KnowledgeCard, KnowledgeDraft } from '../domain/knowledge';
import { cardReference, exchangeListId, legacyReaderReferences, referencesForEntry, selectWikiReference, starredExchangeIds } from './legacy-reader-adapter';
import { REFERENCE_BATCH } from './reference-preferences';
import { AnnotationSelectionTree, checkedIds, MaterialPickerDialog, MaterialPreviewRow, ReferenceSection } from '../components/ChatAnnotations';
import { answerRevisionId } from '../domain/answer-revisions';
import { annotationReferenceChoices, annotationSourceLabel, choiceContent, historicalChoiceId, type AnnotationChoice } from '../domain/chat-references';
import type { Annotation, Conversation, Workspace } from '../domain/types';
import { t } from '../i18n/locale';
import { exchangeMaterial } from './annotation-materials';
import { relatedLabels, relatedWikiMaterials, wikiReferenceKey } from './wiki-related';
import { referenceKinds, type ReferenceItem, type ReferenceKind, type ReferenceScope, type SourceCitation, type WikiRecord } from './wiki-types';

function choiceFor(item:ReferenceItem, choices:Map<string,AnnotationChoice>) {
  const loc=item.locator;
  if (item.kind!=='annotation' || !loc?.annotationId || !loc.answerRevisionId) return;
  let key=loc.subAnnotationId ?? loc.annotationId;
  try {
    const parts=JSON.parse(item.id);
    if (parts[0]==='follow-up') key=parts[2];
  } catch { return; }
  const historic=historicalChoiceId(key,loc.answerRevisionId), row=choices.get(key);
  if (choices.has(historic)) return historic;
  if (!row || row.annotation.conversationId!==loc.conversationId) return;
  const value=choiceContent(row);
  return answerRevisionId(value.kind,value.question,value.answer)===loc.answerRevisionId ? key : undefined;
}

const scopeLabels = {related:'相关资料', staged:'暂存资料', entry:'当前条目', all:'全部资料'} as const;
const kindLabels = {pdf_excerpt:'原文',annotation:'批注',ai_inquiry:'AI',web_summary:'网页'} as const;

export function WikiMaterialPicker({workspace,origins,cards,entryCites,records,continuing,onConfirm,onClose,onSaveCard}:{
  workspace:Workspace; origins:ReferenceItem[]; cards:readonly KnowledgeCard[]; entryCites?:SourceCitation[]; records?:readonly WikiRecord[];
  continuing?:boolean; onConfirm:(items:ReferenceItem[],aiEnabled:boolean,separate:boolean)=>Promise<void>; onClose:()=>void;
  onSaveCard:(draft:KnowledgeDraft)=>Promise<void>;
}) {
  const adding=entryCites!==undefined;
  const [scope,setScope]=useState<ReferenceScope>(()=>origins.length?'related':entryCites?.length?'entry':cards.some(c=>c.staged!==false)?'staged':'all');
  const [query,setQuery]=useState(''),[onlyStarred,setOnlyStarred]=useState(false);
  const [kind,setKind]=useState<ReferenceKind|'all'>('all'),[limit,setLimit]=useState(REFERENCE_BATCH);
  const needle=useDeferredValue(query).trim().toLowerCase();
  const [editingCard,setEditingCard]=useState<KnowledgeCard>();
  const pickedItems=useRef(new Map<string,ReferenceItem>());
  const [separate,setSeparate]=useState(false);
  const [source]=useState(workspace);
  const [extent,setExtent]=useState({before:1,after:1});
  const [ai,setAi]=useState(false),[error,setError]=useState('');
  const model=useMemo(()=>{
    const related=relatedWikiMaterials(source,origins,extent.before,extent.after);
    const owners=new Map(source.conversations.filter(c=>c.deletedAt===undefined).map(c=>[c.id,c]));
    const roots=new Set<Annotation>(related.nearbyRoots);
    for (const item of origins) {
      const loc=item.locator,root=loc?.conversationId && owners.get(loc.conversationId)?.annotations.find(a=>a.id===loc.annotationId);
      if (root && root.deletedAt===undefined) roots.add(root);
    }
    const sources = [...new Set([...roots].map(root => owners.get(root.conversationId)).filter((c): c is Conversation => !!c))];
    const choices=annotationReferenceChoices([...roots]),lookup=new Map(choices.map(c=>[c.id,c]));
    const items=new Map<string,ReferenceItem>(),text:ReferenceItem[]=[],brought:ReferenceItem[]=[];
    const other={family:[] as ReferenceItem[],nearby:[] as ReferenceItem[],turns:[] as ReferenceItem[]};
    for (const group of related.groups) for (const item of group.items) {
      const key=choiceFor(item,lookup);
      if (key) {if (!items.has(key)) items.set(key,item);continue;}
      const id=wikiReferenceKey(item);
      if (items.has(id)) continue;
      items.set(id,item);
      if (group.group==='origins') brought.push(item);
      else if (group.group==='text') text.push(item);
      else other[group.group].push(item);
    }
    return {related,owners,sources,choices,lookup,items,text,brought,other};
  },[source,origins,extent]);
  const [ids,setIds]=useState(()=>new Set(adding ? [] : origins.map(item=>choiceFor(item,model.lookup) ?? wikiReferenceKey(item))));
  function material(row:AnnotationChoice) {
    const owner=model.owners.get(row.annotation.conversationId);
    if (!owner || row.unavailable) throw Error(t('引用资料不可用。'));
    const file=owner.documents?.find(d=>d.pages.some(p=>p.messageId===row.annotation.messageId && p.versionId===row.annotation.versionId));
    return exchangeMaterial(row.annotation,file,{annotationId:row.annotation.id,childId:row.child?.id,turnId:row.turn?.id},row.revision,owner.title);
  }
  const starred=useMemo(()=>starredExchangeIds(source),[source]);
  const library=useMemo(()=>{
    if (scope==='staged') return cards.filter(card=>card.staged!==false).map(cardReference);
    if (scope==='entry') return referencesForEntry(source,cards,entryCites ?? []);
    if (scope==='all') return legacyReaderReferences(source,cards,records ?? []);
    return [];
  },[scope,cards,source,entryCites,records]);
  function matches(item:ReferenceItem) {
    return (!onlyStarred || starred.has(exchangeListId(item) ?? '')) && (!needle ||
      [item.title,item.sourceTitle,item.content].some(value=>value.toLowerCase().includes(needle)));
  }
  const visible=library.filter(item=>(scope!=='all' || kind==='all' || item.kind===kind) && matches(item));
  const pickKey=(item:ReferenceItem)=>choiceFor(item,model.lookup) ?? wikiReferenceKey(item);
  function selectItems(items:ReferenceItem[], checked:boolean) {
    const keys=items.map(item=>{
      const key=pickKey(item);
      if (checked) pickedItems.current.set(key,item);
      else pickedItems.current.delete(key);
      return key;
    });
    setIds(previous=>checkedIds(previous,keys,checked));
  }
  async function submit() {
    try {
      const picked=[...ids].map(id=>{
        const item=pickedItems.current.get(id) ?? model.items.get(id);
        if (item) return selectWikiReference(source,item);
        const row=model.lookup.get(id);
        if (!row) throw Error(t('引用资料不可用。'));
        return material(row);
      });
      await onConfirm([...new Map(picked.map(item=>[wikiReferenceKey(item),item])).values()],ai,separate);
    } catch (err) {setError(err instanceof Error?err.message:t('引用资料不可用。'));}
  }
  function rows(items:ReferenceItem[]) {
    return items.map(raw=>{
      const item=selectWikiReference(source,raw);
      const card=item.cardId && cards.find(c=>c.id===item.cardId);
      return <MaterialPreviewRow key={item.id} title={item.title} content={item.content}
        source={[item.sourceTitle,item.locator?.page && t('第 {0} 页',[item.locator.page])].filter(Boolean).join(' · ')}
        starred={starred.has(exchangeListId(item) ?? '')} checked={ids.has(pickKey(item))} onChange={checked=>selectItems([item],checked)}
        actions={card && <div className="wiki-picker-card-actions">
          <button type="button" className="secondary-button" onClick={()=>setEditingCard(card)}>{t('编辑')}</button>
          {scope==='staged' && <button type="button" className="secondary-button" onClick={()=>void onSaveCard({...card,staged:false}).catch(e=>setError(String(e)))}>{t('移出暂存')}</button>}
        </div>}/>;
    });
  }
  const group=(title:string,items:ReferenceItem[],className:string,initiallyOpen=true,extra?:ReactNode)=>{
    const shown=items.filter(matches),selected=shown.filter(item=>ids.has(pickKey(item))).length;
    if (!shown.length && !extra) return null;
    return <ReferenceSection title={t(title)} selected={selected} total={shown.length} className={className} initiallyOpen={initiallyOpen}>
      {extra}{shown.length>0 && <label className="wiki-picker-group-select">
        <input type="checkbox" checked={selected===shown.length} aria-label={t('全选{0}',[t(title)])}
          ref={input=>{if (input) input.indeterminate=selected>0 && selected<shown.length;}}
          onChange={event=>selectItems(shown,event.target.checked)}/>{t('全选')}</label>}
      {rows(shown)}
    </ReferenceSection>;
  };
  const toolbar = <div className="wiki-picker-controls">
      <div role="group" aria-label={t('资料范围')} className="wiki-picker-scopes">
        {(Object.keys(scopeLabels) as ReferenceScope[]).filter(s=>s!=='entry' || adding).map(s=><button key={s} type="button" aria-pressed={s===scope}
          onClick={()=>{setScope(s);setLimit(REFERENCE_BATCH);}}>{t(scopeLabels[s])}</button>)}
      </div>
      <div className="wiki-picker-search">
        <div className="wiki-picker-query"><Search size={15} aria-hidden="true"/>
          <input type="search" aria-label={t('搜索参考资料')} placeholder={t('搜索参考资料')} value={query}
          onChange={e=>{setQuery(e.target.value);setLimit(REFERENCE_BATCH);}}/>
        </div>
        {scope==='all' && <NativeSelect aria-label={t('资料类型')} value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setLimit(REFERENCE_BATCH);}}>
          <option value="all">{t('全部')}</option>{referenceKinds.map(k=><option value={k} key={k}>{t(kindLabels[k])}</option>)}</NativeSelect>}
        <button type="button" aria-pressed={onlyStarred} onClick={()=>{setOnlyStarred(!onlyStarred);setLimit(REFERENCE_BATCH);}}><Star size={14} fill={onlyStarred?'currentColor':'none'} aria-hidden="true"/>{t('仅看重点')}</button>
      </div>
    </div>;
  const fromAnnotation = origins.some(item=>item.kind==='annotation');
  const tree = !!model.choices.length && <AnnotationSelectionTree choices={model.choices} ids={ids} setIds={setIds} sources={model.sources}
        filter={{query:needle,onlyStarred}} sourceLabel={row=>annotationSourceLabel(model.owners.get(row.annotation.conversationId)!,row.annotation)}/>;
  return <><MaterialPickerDialog className="wiki-material-picker" toolbar={toolbar}
    title={<><BookOpenText size={20} aria-hidden="true"/>{t(adding?'添加资料':'整理到 Wiki')}</>} onClose={onClose} action={t(adding?'添加资料':'进入 Wiki 编辑器')} onApply={submit} error={error} selectedCount={ids.size}
    onClear={()=>{setIds(new Set());pickedItems.current.clear();setError('');}} footerOption={!adding && <>{continuing && <NativeSelect aria-label={t('整理目标')} value={separate?'new':'current'} onChange={e=>setSeparate(e.target.value==='new')}>
      <option value="current">{t('继续当前条目')}</option><option value="new">{t('另建独立条目')}</option></NativeSelect>}<label className="wiki-picker-ai"><input type="checkbox" checked={ai} onChange={e=>setAi(e.target.checked)}/>{t('启用 AI 辅助编辑')}</label></>}>
    {scope==='related' ? <>
      {group('带入的资料',model.brought,'wiki-picker-origin')}
      {fromAnnotation && tree}
      {(!!model.text.length || model.related.unlocated) && group('原文与邻段',model.text,'wiki-picker-text',!origins.every(item=>item.kind==='annotation'),<div className="wiki-picker-neighbors">
        {model.related.unlocated && <small>{t('部分选区仅定位到页，无法确定邻段。')}</small>}
        {(['before','after'] as const).map(side=>(side==='before'?model.related.canBefore:model.related.canAfter) &&
          <button type="button" className="secondary-button" key={side} onClick={()=>setExtent(prev=>({...prev,[side]:prev[side]+1}))}>{t(side==='before'?'向前展开':'向后展开')}</button>)}
      </div>)}
      {(Object.keys(model.other) as (keyof typeof model.other)[]).filter(key=>model.other[key].length).map(key=><div key={key}>
        {group(relatedLabels[key],model.other[key],'wiki-picker-associated',false)}
      </div>)}
      {!fromAnnotation && tree}
      {!model.choices.length && ![...model.brought,...model.text].some(matches) && <p className="chat-annotation-empty">{t('没有匹配的参考资料。')}</p>}
    </> : <>
      {rows(visible.slice(0,limit))}
      {visible.length>limit && <button type="button" className="secondary-button" onClick={()=>setLimit(limit+REFERENCE_BATCH)}>{t('显示更多')}</button>}
      {!visible.length && <p className="chat-annotation-empty">{t('没有匹配的参考资料。')}</p>}
    </>}
  </MaterialPickerDialog>
    {editingCard && <KnowledgeCardEditor draft={editingCard} onClose={()=>setEditingCard(undefined)} onSave={async draft=>{
      await onSaveCard(draft);setEditingCard(undefined);
    }}/>}
  </>;
}
