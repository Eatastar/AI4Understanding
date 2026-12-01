import { contentHash } from '../domain/context-pool';
import { documentSearchTerms, selectDocumentPassages } from '../domain/document-context';
import { bindFollowUps, followUpContext } from '../domain/answer-revisions';
import { boundParentTurn } from '../domain/sub-annotations';
import { subAnnotationPath } from '../domain/sub-annotation-tree';
import type { Annotation, DocumentAttachment, DocumentPage } from '../domain/types';
import type { ReferenceItem } from './wiki-types';

export interface ExchangeSelection { annotationId:string; childId?:string; turnId?:string }
export function exchangeChoices(root: Annotation) {
  const choices: {selection:ExchangeSelection; label:string; id:string}[] = [];
  for (const node of [root,...root.subAnnotations ?? []]) {
    const base = {annotationId:root.id,...(node !== root ? {childId:node.id} : {})};
    if (node.answer || node.note) choices.push({selection:base,label:node.question || node.note!,id:node.id});
    for (const turn of node.followUps ?? []) if (turn.answer && !turn.removed)
      choices.push({selection:{...base,turnId:turn.id},label:turn.question,id:turn.id});
  }
  return choices;
}

export function pageMaterial(file: DocumentAttachment, ownerId: string, page: DocumentPage): ReferenceItem {
  return {id:JSON.stringify(['page',file.id,page.pageNumber]),kind:'pdf_excerpt',title:page.title || 'p. '+page.pageNumber,
    content:page.text, sourceId:file.id,sourceTitle:file.name,createdAt:file.createdAt,linkedPageIds:[],
    locator:{documentId:file.id,conversationId:ownerId,messageId:page.messageId,versionId:page.versionId,page:page.pageNumber}};
}

export function exchangeMaterial(root: Annotation, file: DocumentAttachment, pick: ExchangeSelection): ReferenceItem {
  const page = file.pages.find(p=>p.messageId===root.messageId && p.versionId===root.versionId);
  const child = root.subAnnotations?.find(c=>c.id===pick.childId);
  const owner = child ?? root;
  if (!page || root.deletedAt !== undefined || root.id !== pick.annotationId || pick.childId && !child) throw new Error('所选批注的资料暂不可用。');
  const parts = new Set<string>([root.quote]);
  const add = (turn:{question:string;answer:string}) => parts.add([turn.question,turn.answer].filter(Boolean).join('\n'));
  function addHistory(source:typeof owner, id:string) {
    const turns = bindFollowUps(source);
    const turn = turns.find(t=>t.id===id);
    if (!turn) throw new Error('所选追问已不存在。');
    const context = followUpContext(source,turn,turns);
    if (!context.initial.answer) parts.add('这轮早期追问未记录上级回答版本。');
    else add(context.initial);
    context.history.forEach(add);
    return turn;
  }
  for (const node of child ? subAnnotationPath(root.subAnnotations ?? [],child.id) : []) {
    const source = node.parentSubId ? root.subAnnotations?.find(c=>c.id===node.parentSubId) : root;
    const turn = node.turnIndex && source?.followUps?.[node.turnIndex-1];
    if (turn && source) addHistory(source,turn.id);
    add(boundParentTurn(root,node)); parts.add(node.quotedText);
  }
  const turn = pick.turnId ? addHistory(owner,pick.turnId) : undefined;
  if (pick.turnId && (!turn?.answer || turn.removed) || !turn && !owner.answer && !owner.note) throw new Error('所选问答已移除。');
  if (turn) add(turn); else if (owner.note) parts.add(owner.note); else add(owner);
  const base = pageMaterial(file,root.conversationId,page);
  const id = turn ? ['follow-up',owner.id,turn.id] : [child?'child':'annotation',owner.id];
  const content = [...parts].filter(Boolean).join('\n\n');
  return {...base,id:JSON.stringify([...id,contentHash(content)]),kind:'annotation',title:(turn?.question || owner.question || owner.note || root.quote).slice(0,180),
    content,locator:{...base.locator,annotationId:root.id,...(child?{subAnnotationId:child.id}:{}),quote:root.quote}};
}

/** Page addresses are exact. Textual suggestions use the reader's existing local search. */
export function extraPages(file: DocumentAttachment, request: string) {
  const named = new Set<number>();
  const accessible = new Set(file.pages.filter(page=>page.text.trim()).map(p=>p.pageNumber));
  const unavailable: string[] = [];
  const addresses = /(?:第\s*(\d+)(?:\s*[-–—至到]\s*(?:第\s*)?(\d+))?\s*[页頁]|\b(?:pp?\.|pages?)\s*(\d+)(?:\s*[-–—]\s*(\d+))?)/giu;
  for (const match of request.matchAll(addresses)) {
    const from = Number(match[1] ?? match[3]), to = Number(match[2] ?? match[4] ?? from);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from || to-from >= file.pages.length || !from) { unavailable.push(match[0]); continue; }
    for (let n=from;n<=to;n++) if (accessible.has(n)) named.add(n); else unavailable.push(String(n));
  }
  const description = request.replace(addresses, ' ').trim();
  const terms = documentSearchTerms(description);
  const result = terms.length ? selectDocumentPassages(file, {query:description}, 12000) : undefined;
  const suggestions = result?.matched ? [...new Set(result.passages.filter(p=>terms.some(term=>p.tokens.has(term))).map(p=>p.page))] : [];
  return {named:[...named], suggestions, unavailable};
}
