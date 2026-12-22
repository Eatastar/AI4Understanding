import { bindFollowUps, currentFollowUpIndexes, followUpContext } from '../domain/answer-revisions';
import { pageBlocks, selectedPageBlocks, type SourceBlock } from '../domain/reader-evidence';
import { boundParentTurn } from '../domain/sub-annotations';
import { subAnnotationPath } from '../domain/sub-annotation-tree';
import type { Annotation, Conversation, DocumentAttachment, DocumentPage, SubAnnotation, Workspace } from '../domain/types';
import { exchangeMaterial } from './annotation-materials';
import type { ReferenceItem } from './wiki-types';

export const relatedLabels = { origins:'带入的资料', text:'原文与邻段', family:'关联批注', nearby:'附近的批注', turns:'关联追问' } as const;
export type RelatedGroup = keyof typeof relatedLabels;
type Source = { owner:Conversation; file?:DocumentAttachment; pages:DocumentPage[]; origins:ReferenceItem[] };
type Bound = NonNullable<Parameters<typeof exchangeMaterial>[3]>;

function turnOf(item: ReferenceItem) {
  try {
    const id = JSON.parse(item.id);
    return Array.isArray(id) && id[0]==='follow-up' ? id[2] as string : undefined;
  } catch { return undefined; }
}
function sameParent(a:SubAnnotation,b:SubAnnotation) {
  if (a.parentSubId!==b.parentSubId || (a.turnIndex??0)!==(b.turnIndex??0)) return false;
  if (a.parentRevisionId && b.parentRevisionId) return a.parentRevisionId===b.parentRevisionId;
  return a.parentAnswerHash===b.parentAnswerHash;
}

export function wikiReferenceKey(item:ReferenceItem) {
  const loc=item.locator;
  const excerpt=item.kind==='pdf_excerpt' || (item.kind==='ai_inquiry' && !loc?.annotationId);
  return excerpt && loc?.start!==undefined && loc.quote===item.content
    ? JSON.stringify(['passage',loc.conversationId,loc.documentId,loc.page,loc.messageId,loc.versionId,loc.start,item.content])
    : item.id;
}

/** Build choices from stable anchors in the originating documents or chat messages only. */
export function relatedWikiMaterials(workspace:Workspace, origins:readonly ReferenceItem[], before=1, after=1, chosen?:readonly ReferenceItem[]) {
  const groups:Record<RelatedGroup,Map<string,ReferenceItem>> = {
    origins:new Map(),text:new Map(),family:new Map(),nearby:new Map(),turns:new Map(),
  };
  const sources=new Map<string,Source>();
  let canBefore=false,canAfter=false,unlocated=false;
  const nearbyRoots=new Set<Annotation>();
  for (const item of origins) {
    groups.origins.set(item.id,item);
    const loc=item.locator;
    const owner=loc && workspace.conversations.find(c=>c.id===loc.conversationId && c.deletedAt===undefined);
    if (!owner || !loc) continue;
    const file=owner.documents?.find(d=>d.id===loc.documentId);
    if (loc.documentId && !file) continue;
    const key=JSON.stringify([owner.id,file?.id ?? [loc.messageId,loc.versionId]]);
    if (!sources.has(key)) {
      const message=owner.messages.find(m=>m.id===loc.messageId)?.versions.find(v=>v.id===loc.versionId);
      const pages=file?.pages ?? (message ? [{pageNumber:1,messageId:loc.messageId!,versionId:message.id,text:message.content}] : []);
      sources.set(key,{owner,file,pages,origins:[]});
    }
    sources.get(key)!.origins.push(item);
  }
  for (const source of sources.values()) {
    const {owner,file,pages}=source;
    const cache=new Map<number,SourceBlock[]>(), window=new Map<number,Set<SourceBlock>>(), fallback=new Set<number>();
    const blocks=(p:number)=>{
      if (!cache.has(p)) cache.set(p,pageBlocks(pages[p]));
      return cache.get(p)!;
    };
    const remember=(p:number,block:SourceBlock)=>{
      if (!window.has(p)) window.set(p,new Set());
      window.get(p)!.add(block);
    };
    function expand(p:number,at:number,step:number,limit:number) {
      for (let n=0;n<=limit;n++) {
        at+=step;
        while (p>=0 && p<pages.length && (at<0 || at>=blocks(p).length)) {
          p+=step;
          if (p>=0 && p<pages.length) at=step>0 ? 0 : blocks(p).length-1;
        }
        if (p<0 || p>=pages.length) return false;
        if (n===limit) return true;
        remember(p,blocks(p)[at]);
      }
      return false;
    }
    const addNode=(group:'family'|'nearby'|'turns',root:Annotation,node:Annotation|SubAnnotation,turnId?:string,bound?:Bound)=>{
      if (!bound && !turnId && !node.note && !node.answer) return;
      try {
        const item=exchangeMaterial(root,file,{annotationId:root.id,childId:node===root?undefined:node.id,turnId},bound,owner.title);
        groups[group].set(item.id,item);
      } catch { /* Missing historical bindings cannot supply a verified candidate. */ }
    };
    // One source can bring many turns from the same answer. Preserve the
    // existing exact parent match and never share a branch across versions.
    const branches=new Map<Annotation|SubAnnotation, {turns:ReturnType<typeof bindFollowUps>; expanded:Set<string>}>();
    const branchOf=(node:Annotation|SubAnnotation)=>{
      let branch=branches.get(node);
      if (!branch) {
        branch={turns:bindFollowUps(node),expanded:new Set()};
        branches.set(node,branch);
      }
      return branch;
    };
    const addTurns=(root:Annotation,node:Annotation|SubAnnotation,bound?:Bound)=>{
      const {turns:boundTurns,expanded}=branchOf(node);
      if (!boundTurns.length) return;
      const question=bound?.question ?? node.question, answer=bound?.answer ?? node.answer;
      const key=JSON.stringify([question,answer]);
      if (expanded.has(key)) return;
      expanded.add(key);
      for (const turn of boundTurns) {
        if (!turn.answer || turn.removed) continue;
        let initial;
        try { initial=followUpContext(node,turn,boundTurns).initial; } catch { continue; }
        if (initial.question===question && initial.answer===answer) addNode('turns',root,node,turn.id);
      }
    };
    for (const origin of source.origins) {
      const loc=origin.locator!;
      const p=pages.findIndex(page=>page.messageId===loc.messageId && page.versionId===loc.versionId && (!loc.page || page.pageNumber===loc.page));
      const root=owner.annotations.find(a=>a.id===loc.annotationId && a.deletedAt===undefined);
      if (root?.quote.trim()) {
        const id=JSON.stringify(['excerpt',root.id]);
        groups.text.set(id,{id,kind:'pdf_excerpt',title:root.quote.slice(0,85),content:root.quote,sourceTitle:file?.name??owner.title,
          sourceId:file?.id??owner.id,createdAt:root.createdAt,linkedPageIds:[],locator:{...loc,subAnnotationId:undefined,answerRevisionId:undefined,quote:root.quote}});
      }
      if (p>=0) {
        const quote=loc.quote ?? root?.quote ?? origin.content;
        const focus=selectedPageBlocks(blocks(p),quote,loc.start);
        if (focus.length) {
          for (const block of focus) remember(p,block);
          canBefore=expand(p,blocks(p).indexOf(focus[0]),-1,before) || canBefore;
          canAfter=expand(p,blocks(p).indexOf(focus[focus.length-1]),1,after) || canAfter;
        } else { fallback.add(p);unlocated=true; }
      }
      if (!root) continue;
      const children=root.subAnnotations ?? [];
      const child=children.find(n=>n.id===loc.subAnnotationId);
      const node=child ?? root, turnId=turnOf(origin);
      const {turns}=branchOf(node), turn=turns.find(t=>t.id===turnId);
      let base:Bound|undefined;
      if (turn) {
        try {
          const {initial}=followUpContext(node,turn,turns);
          base={...initial,kind:'answer'};
          if (initial.answer) addNode('family',root,node,undefined,base);
        } catch { continue; }
      }
      addTurns(root,node,base);
      for (const ancestor of child ? subAnnotationPath(children,child.id) : []) {
        const parent=children.find(c=>c.id===ancestor.parentSubId) ?? root;
        const bound=boundParentTurn(root,ancestor), boundTurn=ancestor.turnIndex ? parent.followUps?.[ancestor.turnIndex-1] : undefined;
        addNode('family',root,parent,boundTurn?.id,bound);
        if (boundTurn) {
          try {
            const {turns:parentTurns}=branchOf(parent);
            const {initial}=followUpContext(parent,parentTurns.find(t=>t.id===boundTurn.id)!,parentTurns);
            if (initial.answer) {
              const initialVersion={...initial,kind:'answer'};
              addNode('family',root,parent,undefined,initialVersion);
              addTurns(root,parent,initialVersion);
            }
          } catch { /* The saved child excerpt is still usable. */ }
        } else addTurns(root,parent,bound);
      }
      const childTurns=turn ? new Set([turns.indexOf(turn)+1]) : currentFollowUpIndexes(node,turns);
      if (!turn) childTurns.add(0);
      for (const other of children) {
        const direct=other.parentSubId===child?.id && childTurns.has(other.turnIndex ?? 0);
        if (other.id===child?.id || !(child && sameParent(other,child) || direct && boundParentTurn(root,other).version!=='old')) continue;
        addNode('family',root,other);addTurns(root,other);
      }
    }
    for (const [p,range] of [...window].sort(([a],[b])=>a-b)) {
      const page=pages[p];
      for (const block of [...range].sort((a,b)=>a.start-b.start)) {
        const id=JSON.stringify(['passage',owner.id,page.messageId,page.versionId,block.start,block.end]);
        const loc={conversationId:owner.id,messageId:page.messageId,versionId:page.versionId,start:block.start,quote:block.text,
          ...(file?{documentId:file.id,page:page.pageNumber}:{})};
        groups.text.set(id,{id,kind:'pdf_excerpt',title:block.text.slice(0,85),content:block.text,sourceId:file?.id ?? owner.id,
          sourceTitle:file?.name ?? owner.title,createdAt:file?.createdAt ?? owner.createdAt,locator:loc,linkedPageIds:[]});
      }
    }
    const ownRoots=new Set(source.origins.map(o=>o.locator?.annotationId));
    const visiblePages=new Map([...new Set([...window.keys(),...fallback])].map(p=>[pages[p].messageId,p]));
    for (const note of owner.annotations) {
      const p=visiblePages.get(note.messageId);
      if (p===undefined || pages[p].versionId!==note.versionId || note.deletedAt!==undefined || ownRoots.has(note.id)) continue;
      const offset=(note.anchor as {sourceStart?:number}|null)?.sourceStart;
      const close=fallback.has(p) || selectedPageBlocks(blocks(p),note.quote,offset).some(b=>window.get(p)?.has(b));
      if (!close) continue;
      nearbyRoots.add(note);
      addNode('nearby',note,note);addTurns(note,note);
    }
  }
  for (const item of chosen ?? []) {
    if (Object.values(groups).some(g=>g.has(item.id))) continue;
    const group=turnOf(item)?'turns':item.locator?.annotationId && item.kind==='annotation'?'family':'text';
    groups[group].set(item.id,item);
  }
  const seen=new Set<string>();
  const result=Object.entries(groups).map(([group,items])=>({group:group as RelatedGroup,items:[...items.values()].filter(item=>{
    const key=wikiReferenceKey(item);
    if (seen.has(key)) return false;
    seen.add(key);return true;
  })}));
  return {groups:result,nearbyRoots,canBefore,canAfter,unlocated};
}
export type RelatedMaterials = ReturnType<typeof relatedWikiMaterials>;

