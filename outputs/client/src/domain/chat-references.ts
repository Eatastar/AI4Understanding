import type { Annotation, AnnotationReference, ChatMessage, Conversation, InputMessage, SubAnnotation, SubAnnotationFollowUp } from './types';
import { subAnnotationLabel, subAnnotationPath } from './sub-annotation-tree';
import { answerRevisionId, bindFollowUps, followUpsForAnswer, revisionOf } from './answer-revisions';
import { ANNOTATION_REFERENCE_HEADER, TEXT_REFERENCE_HEADER } from '../../shared/reading-context.mjs';

import type { AnswerRevision } from './reader-report';
import { contentHash } from './context-pool';
import { checkAnnotationInput } from '../../shared/reader-budget.mjs';
export function canReferenceAnnotation(annotation: Annotation): boolean {
  return !annotation.qaRemoved && annotation.deletedAt === undefined && (annotation.mode === 'note' ? annotation.status === 'noted' && Boolean(annotation.note?.trim()) : annotation.status === 'answered');
}
export function canReferenceSubAnnotation(child: SubAnnotation): boolean {
  return child.note !== undefined ? Boolean(child.note.trim()) : Boolean(child.question.trim() && child.answer.trim());
}

export function latestAnsweredFollowUp(owner: Annotation | SubAnnotation) {
  const turns = followUpsForAnswer(owner);
  return turns?.filter(turn => turn.answer.trim()).at(-1);
}

export interface AnnotationChoice {
  id:string; annotation:Annotation; child?:SubAnnotation; turn?:SubAnnotationFollowUp;
  revision?:AnswerRevision; parentId?:string; unavailable?:boolean;
}
export const historicalChoiceId=(id:string,revision:string)=>JSON.stringify(['revision',id,revision]);

export function choiceContent(choice:AnnotationChoice) {
  if (choice.revision) return {question:choice.revision.question,answer:choice.revision.answer,kind:choice.revision.kind};
  const owner=choice.turn ?? choice.child ?? choice.annotation;
  const note='note' in owner ? owner.note : undefined;
  return {question:owner.question,answer:note ?? owner.answer,kind:note===undefined?'answer' as const:'note' as const};
}

export function annotationReferenceChoices(annotations: readonly Annotation[]): AnnotationChoice[] {
  const result:AnnotationChoice[]=[];
  for (const annotation of annotations) {
    if (annotation.deletedAt!==undefined) continue;
    const nodes=[annotation,...annotation.subAnnotations ?? []];
    const owners=new Map(nodes.map(node=>[node.id,node]));
    const versions=new Map<string,Map<string,string>>();
    const rows:AnnotationChoice[]=[];
    function record(choice:AnnotationChoice, history:readonly AnswerRevision[]) {
      const {id}=choice, value=choiceContent(choice), byVersion=new Map<string,string>();
      for (const r of history) {
        const key=answerRevisionId(r.kind,r.question,r.answer), rowId=historicalChoiceId(id,key);
        if (byVersion.has(key) || r.kind===value.kind && r.question===value.question && r.answer===value.answer) continue;
        byVersion.set(key,rowId);byVersion.set(r.hash,rowId);
        rows.push({...choice,id:rowId,revision:r,parentId:id,unavailable:false});
      }
      if (!choice.unavailable) {
        byVersion.set(answerRevisionId(value.kind,value.question,value.answer),id);
        byVersion.set(contentHash(value.answer),id);
      }
      versions.set(id,byVersion);rows.push(choice);
    }
    for (const owner of nodes) {
      const child=owner===annotation ? undefined : owner as SubAnnotation;
      const history=owner.answerRevisions ?? [];
      const original=!child && annotation.originalAnswer && annotation.originalQuestion && !history.some(r=>r.answer===annotation.originalAnswer && r.question===annotation.originalQuestion)
        ? {kind:'answer' as const,question:annotation.originalQuestion,answer:annotation.originalAnswer,hash:contentHash(annotation.originalAnswer)} : undefined;
      const base={annotation,child};
      record({...base,id:owner.id,unavailable:!(child?canReferenceSubAnnotation(child):canReferenceAnnotation(annotation))},original?[...history,original]:history);
      for (const turn of bindFollowUps(owner)) {
        if (turn.removed && !turn.answerRevisions?.length) continue;
        const parentId=versions.get(owner.id)?.get(turn.parentRevisionId ?? revisionOf(owner)) ?? owner.id;
        record({...base,id:turn.id,turn,parentId,unavailable:!!turn.removed || !turn.answer.trim()},turn.answerRevisions ?? []);
      }
    }
    for (const row of rows) {
      if (!row.child || row.turn || row.revision) continue;
      const child=row.child,parent=owners.get(child.parentSubId ?? annotation.id);
      const owner=child.turnIndex ? parent?.followUps?.[child.turnIndex-1] : parent;
      row.parentId=owner && versions.get(owner.id)?.get(child.parentRevisionId ?? child.parentAnswerHash ?? '') || owner?.id || parent?.id || annotation.id;
    }
    // Keep disabled ancestors only when needed to reach a saved descendant.
    const byId=new Map(rows.map(row=>[row.id,row])),keep=new Set<string>();
    for (const row of rows) if (!row.unavailable) {
      let parent:AnnotationChoice|undefined=row;
      while (parent && !keep.has(parent.id)) {keep.add(parent.id);parent=parent.parentId?byId.get(parent.parentId):undefined;}
    }
    result.push(...rows.filter(row=>keep.has(row.id)));
  }
  return result;
}
export interface AnnotationReferenceBranch extends AnnotationChoice {
  children: AnnotationReferenceBranch[];
}

export function annotationReferenceBranches(choices: readonly AnnotationChoice[], sources: readonly Pick<Conversation, 'documents' | 'messages'>[] = []): AnnotationReferenceBranch[] {
  const nodes = new Map<string, AnnotationReferenceBranch>(choices.map(choice => [choice.id, { ...choice, children: [] }]));
  const roots: AnnotationReferenceBranch[] = [];
  for (const node of nodes.values()) {
    const parent=node.parentId && nodes.get(node.parentId);
    if (parent && parent.annotation===node.annotation) parent.children.push(node);
    else roots.push(node);
  }
  for (const node of nodes.values()) {
    if (node.children.length < 2) continue;
    // Selections in the displayed answer come first, followed by the saved
    // sequence of follow-ups and older versions. Stable sort keeps that sequence.
    const text = choiceContent(node).answer;
    const ranked = node.children.map(row => {
      const child = row.child;
      const kind = row.revision ? 2 : row.turn ? 1 : 0;
      const offset = !kind && child ? child.quoteOffset ?? uniqueOffset(text, child.quotedText) : 0;
      return {row, kind, offset, block: !kind ? child?.blockIndex ?? Infinity : 0,
        created: !kind ? child?.createdAt ?? 0 : 0};
    });
    ranked.sort((a,b) => a.kind-b.kind || a.offset-b.offset || a.block-b.block || a.created-b.created);
    node.children = ranked.map(item => item.row);
  }

  if (!sources.length || roots.length < 2) return roots;
  const key = (message: string, version: string) => JSON.stringify([message, version]);
  const needed = new Set(roots.map(({annotation: a}) => key(a.messageId, a.versionId)));
  const locations = new Map<string, {group: number; page: number; version: number; text: string}>();
  let group = 0;
  for (const source of sources) {
    for (const file of source.documents ?? []) {
      for (const page of file.pages) {
        const id = key(page.messageId, page.versionId);
        if (needed.delete(id)) locations.set(id, {group, page:page.pageNumber, version:0, text:page.text});
      }
      group++;
    }
    source.messages.forEach((message, page) => message.versions.forEach((v, version) => {
      const id = key(message.id, v.id);
      if (needed.delete(id)) locations.set(id, {group, page, version, text:v.content});
    }));
    group++;
  }
  return roots.map(row => {
    const a = row.annotation, location = locations.get(key(a.messageId, a.versionId));
    const anchor = a.anchor as {sourceStart?: number; selectors?: {start?: number}[]; start?: number} | null;
    const offset = anchor?.sourceStart ?? anchor?.selectors?.[0]?.start ?? anchor?.start;
    const figure = a.figure;
    return {row, group:location?.group ?? Infinity, page:location?.page ?? Infinity, version:location?.version ?? 0,
      offset:typeof offset === 'number' && Number.isFinite(offset) && offset >= 0 ? offset : uniqueOffset(location?.text ?? '', a.quote),
      block:figure?.ebook?.block ?? Infinity, y:figure?.ebook?.y ?? figure?.rect.y ?? Infinity, x:figure?.ebook?.x ?? figure?.rect.x ?? Infinity};
  }).sort((a,b) => a.group-b.group || a.page-b.page || a.version-b.version || a.offset-b.offset
      || a.block-b.block || a.y-b.y || a.x-b.x || (a.row.annotation.slotIndex ?? 0)-(b.row.annotation.slotIndex ?? 0)
      || a.row.annotation.createdAt-b.row.annotation.createdAt)
    .map(item => item.row);
}

function uniqueOffset(text: string, quote: string): number {
  if (!quote) return Infinity;
  const at = text.indexOf(quote);
  return at >= 0 && text.indexOf(quote, at+1) < 0 ? at : Infinity;
}


export function searchAnnotationReferenceBranches(roots: AnnotationReferenceBranch[], query: string, onlyStarred=false): AnnotationReferenceBranch[] {
  const needle = query.trim().toLowerCase();
  if (!needle && !onlyStarred) return roots;
  // Visit children before their parents so matches retain the path to the source.
  const nodes = roots.slice();
  for (let i = 0; i < nodes.length; i++) nodes.push(...nodes[i].children);
  const found = new Map<string, AnnotationReferenceBranch>();
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    const { annotation, child } = node;
    const {question,answer}=choiceContent(node);
    const searchable = [child?.quotedText ?? annotation.quote,question,answer];
    const children = node.children.flatMap(branch => found.get(branch.id) ?? []);
    const eligible=!onlyStarred || !!(node.turn ?? node.child ?? node.annotation).starred;
    if (children.length || eligible && searchable.some(text => text?.toLowerCase().includes(needle))) {
      found.set(node.id, { ...node, children,...(!eligible?{unavailable:true}:{}) });
    }
  }
  return roots.flatMap(root => found.get(root.id) ?? []);
}

export function annotationSourceLabel(conversation: Conversation, annotation: Annotation): string {
  for (const document of conversation.documents || []) {
    const page = document.pages.find(item => item.messageId === annotation.messageId && item.versionId === annotation.versionId);
    if (page) return `${document.name} · ${document.kind === 'epub' || document.kind === 'mobi' || document.kind === 'azw3' ? 'ch.' : 'p.'} ${page.pageNumber}`;
  }
  return 'AI 回答';
}
export function captureAnnotationReferences(conversation: Conversation, annotationIds: readonly string[], available=annotationReferenceChoices(conversation.annotations)): AnnotationReference[] {
  const ids = [...new Set(annotationIds)];
  if (!ids.length) return [];
  const choices=new Map(available.map(row=>[row.id,row]));
  return ids.map(id=>{
    const choice=choices.get(id);
    if (!choice || choice.unavailable) throw new Error('引用的批注已删除或尚未保存，请重新选择。');
    const {annotation,child,turn,revision}=choice;
    const {kind,question,answer}=choiceContent(choice);
    const document=conversation.documents?.find(file=>file.pages.some(p=>p.messageId===annotation.messageId && p.versionId===annotation.versionId));
    const page=document?.pages.find(p=>p.messageId===annotation.messageId && p.versionId===annotation.versionId);
    const qa=kind==='note' ? {question:'',answer:'',note:answer} : {question,answer};
    return {
      annotationId:annotation.id,label:annotationSourceLabel(conversation,annotation),quote:annotation.quote,
      source:{conversationId:annotation.conversationId,messageId:annotation.messageId,versionId:annotation.versionId,
        ...(document && page ? {documentId:document.id,page:page.pageNumber}:{})},
      mode:child ? annotation.mode==='note'?'note':'ask' : kind==='note'?'note':'ask',
      answerRevisionId:answerRevisionId(kind,question,answer),...(turn?{turnId:turn.id,parentRevisionId:turn.parentRevisionId}:{}),...(revision?{historical:true as const}:{}),
      ...(child ? {question:'',answer:'',subAnnotation:{...qa,id:child.id,quotedText:child.quotedText,
        ...(child.parentSubId?{parentSubId:child.parentSubId}:{}),...(child.parentRevisionId?{parentRevisionId:child.parentRevisionId}:{}),
        ...(child.turnIndex?{turnIndex:child.turnIndex}:{}),
        path:subAnnotationPath(annotation.subAnnotations ?? [],child.id).map(node=>subAnnotationLabel(node.quotedText))}} : qa)
    };
  });
}

export function annotationSnapshotKey(reference:AnnotationReference) {
  const id=reference.turnId ?? reference.subAnnotation?.id ?? reference.annotationId;
  return reference.answerRevisionId ? historicalChoiceId(id,reference.answerRevisionId) : id;
}

export function checkChatReferenceBudget(messages:readonly InputMessage[],limit:number) {
  checkAnnotationInput(messages,limit);
}
export function annotationReferenceText(reference: AnnotationReference): string {
  if (reference.mode==='note' && !reference.subAnnotation && !reference.turnId) return `笔记：\n${reference.note || ''}`;
  const parent = `批注问题：\n${reference.question}\n批注回答：\n${reference.answer}`;
  const child = reference.subAnnotation;
  const turns = (child?.followUps ?? reference.followUps)?.map((turn, index) => `第 ${index + 1} 轮续问：\n${turn.question}\n回答：\n${turn.answer}`) ?? [];
  if (!child && reference.turnId) return ['追问：',reference.question,'回答：',reference.answer].join('\n');
  if (!child) return [parent, ...turns].join('\n\n');
  const content = child.note !== undefined ? `子批注笔记（读者自己的理解）：\n${child.note}`
    : `子批注问题：\n${child.question}\n子批注回答：\n${child.answer}`;
  return [
    child.path?.length ? `子批注路径：${child.path.join(' → ')}` : parent,
    `子批注选段：\n${child.quotedText}\n${content}`,
    ...turns,
  ].join('\n\n');
}

export function formatAnnotationReference(reference:AnnotationReference,index:number) {
  const variant=[reference.historical?'历史版本':'',reference.turnId?'追问':''].filter(Boolean).join(' · ');
  return `引用批注 ${index+1}（${reference.label}${variant?' · '+variant:''}）：\n原文选段：\n${reference.quote}\n${annotationReferenceText(reference)}`;
}

export function chatQuestionContent(message: ChatMessage, question: string): string {
  if (!message.annotationReferences?.length && !message.textReference) return question;
  const references = (message.annotationReferences || []).map(formatAnnotationReference).join('\n\n');
  const quote = message.textReference ? `用户选中的引用文字（${message.textReference.label}）：\n${message.textReference.text}` : '';
  const header = message.textReference ? TEXT_REFERENCE_HEADER : ANNOTATION_REFERENCE_HEADER;
  const content = `${header}\n\n${[quote, references].filter(Boolean).join('\n\n')}\n\n用户本次聊天问题：\n${question}`;
  if (content.length > 2_000_000) throw new Error('引用的批注内容过长，请减少选择后再发送。');
  return content;
}
/** A round starts at a user question and includes its following assistant messages. */
export function chatRound(messages: readonly ChatMessage[], messageId: string): ChatMessage[] {
  const index = messages.findIndex(message => message.id === messageId);
  if (index < 0) throw new Error('这轮对话已不存在。');
  let start = index;
  while (start > 0 && messages[start].role !== 'user') start--;
  let end = start + 1;
  while (end < messages.length && messages[end].role !== 'user') end++;
  return messages.slice(start, end);
}
