import { contentHash } from '../domain/context-pool';
import { documentSearchTerms, selectDocumentPassages } from '../domain/document-context';
import { answerRevisionId, bindFollowUps, followUpContext } from '../domain/answer-revisions';
import { boundParentTurn } from '../domain/sub-annotations';
import { subAnnotationPath, subAnnotationSubtree } from '../domain/sub-annotation-tree';
import type { Annotation, SubAnnotation, SubAnnotationFollowUp, DocumentAttachment, DocumentPage } from '../domain/types';
import type { ReferenceItem } from './wiki-types';

export interface ExchangeSelection { annotationId:string; childId?:string; turnId?:string }
export function exchangeChoices(root: Annotation) {
  const choices: {selection:ExchangeSelection; label:string; id:string; starred?:true}[] = [];
  for (const node of [root,...root.subAnnotations ?? []]) {
    const base = {annotationId:root.id,...(node !== root ? {childId:node.id} : {})};
    if (node.answer || node.note) choices.push({selection:base,label:node.question || node.note!,id:node.id,starred:node.starred});
    for (const turn of node.followUps ?? []) if (turn.answer && !turn.removed)
      choices.push({selection:{...base,turnId:turn.id},label:turn.question,id:turn.id,starred:turn.starred});
  }
  return choices;
}

type StarRow = Annotation | SubAnnotation | SubAnnotationFollowUp;

function setRowStar<T extends StarRow>(row:T, starred:boolean):T {
  if (!!row.starred === starred) return row;
  const next = {...row};
  if (starred) next.starred = true;
  else delete next.starred;
  return next;
}

// Follow-ups belong to their window, including those bound to an earlier answer.
// A removed exchange keeps its position and may still have live descendants.
export function scopedStarRows(root:Annotation, childId:string | undefined, descendants:boolean):StarRow[] {
  if (root.deletedAt !== undefined) return [];
  const children = root.subAnnotations ?? [];
  const start = childId === undefined ? root : children.find(child => child.id === childId);
  if (!start) return [];
  const branch = descendants && childId !== undefined ? subAnnotationSubtree(children, childId) : undefined;
  const owners = !descendants ? [start] : branch ? children.filter(child => branch.has(child.id)) : [root, ...children];
  const rows:StarRow[] = [];
  for (const owner of owners) {
    const live = 'status' in owner ? !owner.qaRemoved && owner.status !== 'draft' : true;
    if (live && (owner.note?.trim() || owner.question.trim() || ('request' in owner && owner.request?.question.trim()))) rows.push(owner);
    for (const turn of owner.followUps ?? []) if (!turn.removed && turn.question.trim()) rows.push(turn);
  }
  return rows;
}

export function setScopeStars(root:Annotation, childId:string | undefined, descendants:boolean, starred:boolean):Annotation {
  const changes = new Set(scopedStarRows(root,childId,descendants).filter(row => !!row.starred !== starred));
  if (!changes.size) return root;
  function update<T extends Annotation | SubAnnotation>(owner:T):T {
    const next = changes.has(owner) ? setRowStar(owner,starred) : owner;
    return owner.followUps?.some(turn => changes.has(turn))
      ? {...next,followUps:owner.followUps.map(turn => changes.has(turn) ? setRowStar(turn,starred) : turn)} : next;
  }
  const next = update(root);
  const children = root.subAnnotations?.map(update);
  return children?.some((child,i) => child !== root.subAnnotations![i]) ? {...next,subAnnotations:children} : next;
}

export function toggleExchangeStar(root:Annotation,childId?:string,turnId?:string):Annotation {
  const flip=<T extends StarRow>(row:T):T=>setRowStar(row,!row.starred);
  const change=<T extends Annotation|SubAnnotation>(owner:T):T=>turnId?
    {...owner,followUps:owner.followUps?.map(turn=>turn.id===turnId?flip(turn):turn)}:flip(owner);
  if(!childId) return change(root);
  return {...root,subAnnotations:root.subAnnotations?.map(child=>child.id===childId?change(child):child)};
}

// Only the checked exchange and its primary excerpt are public. The AI editor's
// context also contains ancestors, other turns and internal version bindings.
export function selectedReferenceMarkdown(items: readonly ReferenceItem[], checked: ReadonlySet<string>) {
  return items.filter(item => checked.has(item.id)).map(item => {
    const source = item.locator?.documentId ? item.sourceTitle.split(/[\\/]/).pop() : '';
    const location = [source, item.locator?.page && 'p. ' + item.locator.page].filter(Boolean).join(' · ');
    const excerpt = item.exchange && item.locator?.documentId && item.locator.quote;
    const text = item.exchange?.text ?? item.content;
    const label = item.title.trim();
    const title = !item.exchange && label && !text.startsWith(label) ? label : '';
    const heading = [title, location].filter(Boolean).join(' · ');
    return [heading && '## ' + heading,
      excerpt && excerpt.split(/\r?\n/).map(line => '> ' + line).join('\n'), text].filter(Boolean).join('\n\n');
  }).join('\n\n');
}

export function pageMaterial(file: DocumentAttachment, ownerId: string, page: DocumentPage): ReferenceItem {
  return {id:JSON.stringify(['page',file.id,page.pageNumber]),kind:'pdf_excerpt',title:page.title || 'p. '+page.pageNumber,
    content:page.text, sourceId:file.id,sourceTitle:file.name,createdAt:file.createdAt,linkedPageIds:[],
    locator:{documentId:file.id,conversationId:ownerId,messageId:page.messageId,versionId:page.versionId,page:page.pageNumber}};
}

export function exchangeMaterial(root: Annotation, file: DocumentAttachment | undefined, pick: ExchangeSelection,
  bound?: {question:string;answer:string;kind:string}, conversationTitle?: string): ReferenceItem {
  const page = file?.pages.find(p=>p.messageId===root.messageId && p.versionId===root.versionId);
  const child = root.subAnnotations?.find(c=>c.id===pick.childId);
  const owner = child ?? root;
  if (file && !page || root.deletedAt !== undefined || root.id !== pick.annotationId || pick.childId && !child) throw new Error('所选批注的资料暂不可用。');
  const parts = new Set<string>([root.quote]);
  const qaText = (turn:{question:string;answer:string}) => [turn.question,turn.answer].filter(Boolean).join('\n');
  const add = (turn:{question:string;answer:string}) => parts.add(qaText(turn));
  function addHistory(source:typeof owner, id:string) {
    const turns = bindFollowUps(source);
    const turn = turns.find(t=>t.id===id);
    if (!turn) throw new Error('所选追问已不存在。');
    let context;
    try {context=followUpContext(source,turn,turns);}
    catch {parts.add('这轮早期追问未记录上级回答版本。');return turn;}
    if (!context.initial.answer) parts.add('这轮早期追问未记录上级回答版本。');
    else add(context.initial);
    context.history.forEach(add);
    return turn;
  }
  const path=child ? subAnnotationPath(root.subAnnotations ?? [],child.id) : [];
  const bindings:NonNullable<NonNullable<ReferenceItem['exchange']>['path']>=[];
  for (const node of path) {
    const source = node.parentSubId ? root.subAnnotations?.find(c=>c.id===node.parentSubId) : root;
    const turn = node.turnIndex && source?.followUps?.[node.turnIndex-1];
    if (turn && source) addHistory(source,turn.id);
    const parent=boundParentTurn(root,node);
    add(parent); parts.add(node.quotedText);
    bindings.push({node:node.id,parent:node.parentSubId ?? root.id,turn:node.turnIndex,...(!node.parentRevisionId && parent.kind==='selection'?{parentHash:node.parentAnswerHash}:{}),
      revision:node.parentRevisionId ?? (parent.kind==='selection'?undefined:answerRevisionId(parent.kind,parent.question,parent.answer))});
  }
  const turn = pick.turnId ? addHistory(owner,pick.turnId) : undefined;
  if (!bound && (pick.turnId && (!turn?.answer || turn.removed) || !turn && !owner.answer && !owner.note)) throw new Error('所选问答已移除。');
  const kind=bound?.kind ?? (turn || !owner.note ? 'answer' : 'note');
  const own=bound ?? turn ?? owner;
  const value=kind==='note' && !bound ? owner.note! : own.answer;
  const revision=kind==='note' || kind==='answer' ? answerRevisionId(kind,own.question,value) : undefined;
  const text=kind==='answer' ? qaText(own) : value;
  const ancestors=[...parts].filter(part=>part && part!==text);
  parts.add(text);
  const offset=(root.anchor as {sourceStart?:number}|null)?.sourceStart;
  const base = file && page ? pageMaterial(file,root.conversationId,page) : {
    sourceId:root.conversationId,sourceTitle:conversationTitle ?? '',createdAt:root.createdAt,linkedPageIds:[],
    locator:{conversationId:root.conversationId,messageId:root.messageId,versionId:root.versionId}
  };
  const id = turn ? ['follow-up',owner.id,turn.id] : [child?'child':'annotation',owner.id];
  const content = [...parts].filter(Boolean).join('\n\n');
  return {...base,id:JSON.stringify([...id,contentHash(content)]),kind:'annotation',title:((bound ? bound.question || bound.answer : turn?.question || owner.question || owner.note) || root.quote).slice(0,180),
    content,exchange:{ancestors,text,path:[...bindings,...(turn?[{node:turn.id,parent:owner.id,revision:turn.parentRevisionId,turn:turn.priorTurn,priorRevision:turn.priorRevision}]:[])]},locator:{...base.locator,...(revision?{answerRevisionId:revision}:{}),...(offset!==undefined?{start:offset}:{}),...(root.figure?{bbox:[root.figure.rect.x,root.figure.rect.y,root.figure.rect.width,root.figure.rect.height] as [number,number,number,number]}:{}),annotationId:root.id,...(child?{subAnnotationId:child.id}:{}),quote:root.quote}};
}

// One canonical copy of each passage. References keep their original order and identity.
export function wikiRequestReferences(items:readonly ReferenceItem[], body:Record<string,string>={}) {
  type Place={material:number; part:'text'|number} | {body:string; from:number; to:number};
  const places=new Map<string,Place>();
  const bodies=Object.entries(body);
  // The draft retains the full local IDs. The model only needs equality and branch order.
  const ids=new Map<string,number>();
  function localId(scope:string,value?:string) {
    if(!value) return;
    const key=scope+':'+value, previous=ids.get(key);
    if(previous!==undefined) return previous;
    const next=ids.size+1;ids.set(key,next);return next;
  }
  function place(text:string, own:Place) {
    let found=places.get(text);
    if (!found) {
      for (const [key,value] of bodies) {
        const from=value.indexOf(text);
        if (text && from>=0) {found={body:key,from,to:from+text.length};break;}
      }
      places.set(text,found ?? own);
    }
    return found ?? own;
  }
  const selected=items.map((item,i)=>place(item.exchange?.text ?? item.content,{material:i+1,part:'text'}));
  return items.map((item,i)=>{
    const loc=item.locator, own=selected[i];
    const context=item.exchange?.ancestors.map((part,j)=>{
      const ref=place(part,{material:i+1,part:j+1});
      return 'material' in ref && ref.material===i+1 && ref.part===j+1 ? part : ref;
    });
    const direct='material' in own && own.material===i+1 && own.part==='text';
    const path=item.exchange?.path;
    return {material:i+1,title:item.title,source:item.sourceTitle,page:loc?.page,
      ...(loc?.annotationId?{root:localId('node',loc.annotationId),node:localId('node',path?.at(-1)?.node ?? loc.subAnnotationId ?? loc.annotationId),
        version:localId('version',loc.answerRevisionId),document:localId('doc',loc.documentId)}:{}),
      ...(path?.length?{path:path.map(edge=>({node:localId('node',edge.node),parent:localId('node',edge.parent),
        parentVersion:localId('version',edge.revision),parentHash:localId('hash',edge.parentHash),turn:edge.turn,priorVersion:localId('version',edge.priorRevision)}))}:{}),
      ...(context?.length?{context}:{}),text:direct?(item.exchange?.text ?? item.content):'',...(!direct?{sameAs:own}:{})};
  });
}

export interface WikiSourceDocument { file: DocumentAttachment; ownerId: string; allowFull: boolean }

/** Only resolve explicit addresses inside the documents brought into this edit. */
export function wikiInstructionSources(instruction: string, available: readonly WikiSourceDocument[]) {
  const namedFiles = available.filter(({file}) => instruction.toLowerCase().includes(file.name.toLowerCase()));
  const documents = namedFiles.length ? namedFiles : available;
  const found = new Map<string,ReferenceItem>(), missing = new Set<string>();
  const suggestions = new Map<string,ReferenceItem>();
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const pageRef = (source: WikiSourceDocument, page: DocumentPage) => pageMaterial(source.file,source.ownerId,page);
  const add = (item: ReferenceItem) => found.set(item.id,item);
  const choose = (label: string, candidates: ReferenceItem[]) => {
    if (candidates.length===1) add(candidates[0]);
    else { missing.add(label); for (const item of candidates.slice(0,8)) suggestions.set(item.id,item); }
  };
  const hints = (label: string) => {
    const terms = documentSearchTerms(label);
    for (const source of documents) {
      if (!terms.length) continue;
      const result=selectDocumentPassages(source.file,{query:label},6000);
      for (const p of result.passages.filter(p=>terms.some(term=>p.tokens.has(term))).slice(0,4)) {
        const page=source.file.pages.find(page=>page.pageNumber===p.page);
        if (page) { const item=pageRef(source,page); suggestions.set(item.id,item); }
      }
    }
  };
  const exactPages = (match: (page: DocumentPage) => boolean) => documents.flatMap(source =>
    source.file.pages.filter(p=>p.text.trim() && match(p)).map(page=>pageRef(source,page)));
  const number = (s:string) => {
    if (!/^[一二三四五六七八九十]+$/u.test(s)) return s;
    const digits='零一二三四五六七八九';
    const [tens,ones]=s.split('十');
    return String(ones===undefined ? digits.indexOf(tens) : 10*(tens?digits.indexOf(tens):1)+(ones?digits.indexOf(ones):0));
  };
  const clauses = instruction.normalize('NFKC').split(/[。；;！!？?，,\n]/u);
  for (const clause of clauses) {
    if (/(?:不要|不必|无需|不需|不用|勿|不参考|do not|don't|without|ignore)\s*(?:(?:再|额外)\s*)?(?:参考|参照|引用|结合|附上|提供|使用|第|read|use|refer|consult|page)/iu.test(clause)) continue;
    const positive=clause.replace(/第\s*([一二三四五六七八九十]+)\s*([页頁])/gu,(_,n,end)=>'第'+number(n)+end)
      .replace(/第\s*(\d+(?:\s*[、和与]\s*\d+)+)\s*[页頁]/gu,(_,ns:string)=>ns.split(/\s*[、和与]\s*/u).map(n=>'第'+n+'页').join('、'));
    let addressed = false;
    for (const m of positive.matchAll(/第\s*(\d+)(?:\s*[-–—至到]\s*第?\s*(\d+))?\s*[页頁]|\b(?:pp?\.|pages?)\s*(\d+)(?:\s*[-–—]\s*(\d+))?/giu)) {
      addressed=true;
      const first=Number(m[1]??m[3]), last=Number(m[2]??m[4]??first);
      if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || !first || last<first || last-first>=Math.max(1,...documents.map(d=>d.file.pages.length))) {missing.add(m[0]);continue;}
      for (let n=first;n<=last;n++) choose('p. '+n,exactPages(p=>p.pageNumber===n));
    }
    for (const m of positive.matchAll(/(?:公式|方程|等式|式|eq(?:uation)?\.?)\s*[(（]?\s*([A-Z]?\d+(?:[.-]\d+)*[a-z]?)\s*[)）]?/giu)) {
      addressed=true;
      const label=escape(m[1]);
      const tag=new RegExp('\\(\\s*'+label+'\\s*\\)\\s*[.,;]?\\s*$','iu');
      choose(m[0],exactPages(page=>{
        const lines=page.text.normalize('NFKC').split('\n');
        return lines.some((line,i)=>{
          const match=tag.exec(line);
          if (!match) return false;
          const expression=line.slice(0,match.index).trim() || lines[i-1] || '';
          return /[=<>≔≡≈≤≥∑∫∂√±×^]/u.test(expression);
        });
      }));
    }
    for (const m of positive.matchAll(/(?:第\s*([\d.一二三四五六七八九十百]+)\s*([章节章節])|(?:§\s*|(?:sec(?:tion)?\.?|chapter)\s+)([a-z]?\d+(?:\.\d+)*))/giu)) {
      addressed=true;
      const num=number(m[1]??m[3]), label=escape(num);
      const heading=new RegExp('^\\s*(?:#{1,6}\\s*)?(?:第\\s*(?:'+label+'|'+escape(m[1]??num)+')\\s*[章节章節]|(?:(?:section|chapter)\\s+|§\\s*)?'+label+'(?:[.)、:]?(?:\\s+|$)))','iu');
      const matches: ReferenceItem[][]=[];
      for (const source of documents) {
        for (const [idx,page] of source.file.pages.entries()) {
          if (!page.text.trim()) continue;
          if (page.title && heading.test(page.title)) {matches.push([pageRef(source,page)]);continue;}
          const lines=page.text.split('\n'), start=lines.findIndex(l=>l.trim().length<150 && !/\.{3,}|…/u.test(l) && heading.test(l));
          if (start<0) continue;
          const section:ReferenceItem[]=[];
          let bounded=false;
          for (let j=idx;j<source.file.pages.length;j++) {
            const part=source.file.pages[j], from=j===idx?start:0, rows=part.text.split('\n');
            const end=rows.findIndex((line,k)=>{
              if (k<from || (j===idx && k===from) || line.length>150) return false;
              const next=/^\s*(?:#{1,6}\s*)?(?:(?:section|chapter)\s+|§\s*)?([A-Z]?\d+(?:\.\d+)*)\.?\s+\p{L}/iu.exec(line);
              return /^\s*第\s*[\d一二三四五六七八九十百]+\s*[章節节]/u.test(line) || !!next && next[1].split('.').length<=num.split('.').length;
            });
            const text=rows.slice(from,end<0?undefined:end).join('\n').trim();
            if (!part.text.trim()) break;
            if (text) { const item=pageRef(source,part);const offset=part.text.indexOf(text);
              section.push({...item,id:JSON.stringify(['section',source.file.id,num,part.pageNumber,offset]),content:text,locator:{...item.locator,start:offset,quote:text.slice(0,160)}}); }
            if (end>=0 || (idx===j && j===source.file.pages.length-1)) { bounded=true;break; }
          }
          if (section.length && bounded) matches.push(section);
          else if (section.length) { missing.add(m[0]);suggestions.set(section[0].id,section[0]); }
        }
      }
      if (matches.length===1 && !missing.has(m[0])) matches[0].forEach(add);
      else {missing.add(m[0]);matches.forEach(items=>suggestions.set(items[0].id,items[0]));}
    }
    const full=/(?:参考|参照|结合|附上|使用|阅读|依据|根据)\s*(?:(?:当前|这篇|本文|本篇|这份|论文|文献|的)\s*)*(?:全文|整篇原文)|\b(?:use|consult|refer to)\s+the (?:full (?:text|paper)|entire (?:paper|document))/iu.exec(positive);
    if (full) {
      addressed=true;
      const source=documents.length===1?documents[0]:undefined;
      if (source?.allowFull && source.file.pages.length && source.file.pages.every(p=>p.text.trim())) source.file.pages.forEach(p=>add(pageRef(source,p)));
      else missing.add(full[0]);
    }
    const cue=/(?:参考|参照|对照|结合|依据|根据|引自|consult|refer to|(?=原文(?:中|里|的)))\s*(.+?)(?=[,，]|$)/iu.exec(positive);
    const quote=cue?.[1].match(/[“"「《]([^”"」》]+)[”"」》]/u)?.[1];
    const explicit=cue && /原文|论文|文献|章节|一节|段落|paper|document|paragraph|section/iu.test(cue[1]);
    if (cue && (quote || explicit && !addressed) && !/(?:所选|勾选|选中|这些|上述|暂存|已选|selected|these (?:sources|notes))/iu.test(cue[1])) {
      const name=quote ?? cue[1].replace(/^(?:论文|文献|原文)(?:中|里|的)*\s*/u,'').replace(/(?:所在的)?(?:这一段|那一段|这段|一节|段落|所在章节)$/u,'').trim();
      if (name) {
        const needle=normalize(name), hits=exactPages(p=>normalize(p.title??'')===needle || normalize(p.text).includes(needle));
        choose(cue[1],hits);if (!hits.length) hints(name);
      }
    }
  }
  return {materials:[...found.values()],missing:[...missing],suggestions:[...suggestions.values()]};
}
