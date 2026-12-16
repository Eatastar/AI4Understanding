import { annotationAttempt, annotationReaderPlan, type ReaderBranch } from './reader-context';
import { answerRevisionId, bindFollowUps, currentFollowUpIndexes, followUpContext, previousRevision, revisionOf } from './answer-revisions';
import type { ReaderPolicy, ReaderReport } from './reader-report';
import { isParentAnswerGenerating } from './annotation-state';
import { contentHash } from './context-pool';
import { subAnnotationLabel, subAnnotationPath, subAnnotationSubtree } from './sub-annotation-tree';
import { textPreview } from './text-preview';
import type { Annotation, Conversation, SubAnnotation, SubAnnotationFollowUp } from './types';
import { buildAnnotationContext, makeId, replaceAnnotation } from './workspace';

export type SubAnnotationAnchor = Pick<SubAnnotation, 'quotedText' | 'blockIndex' | 'quoteOffset' | 'parentAnswerHash' | 'parentSubId' | 'turnIndex'>;
export type SubAnnotationDraft = SubAnnotationAnchor & { siblingOf?: string };
export type SubAnnotationEdit = Partial<Pick<SubAnnotation, 'question' | 'answer'>> & { note?: never }
  | { note: string; question?: never; answer?: never };
export interface SubAnnotationTarget { annotationId: string; childId?: string; followUpId?: string; replacement?: {question:string; revision:string} }

function findSubAnnotationParent(conversation: Conversation | undefined, id: string) {
  if (!conversation || conversation.deletedAt !== undefined) return;
  const parent = conversation.annotations.find(item => item.id === id);
  return parent && isSubAnnotationParent(parent) ? parent : undefined;
}

/** A stored index is only meaningful for the exact Markdown revision it refers to. */
export function subAnnotationBlock(child: Pick<SubAnnotation, 'blockIndex' | 'parentAnswerHash'>, answerHash: string, blockCount: number): number | undefined {
  const index = child.blockIndex;
  return child.parentAnswerHash === answerHash && index !== undefined && Number.isSafeInteger(index) && index >= 0 && index < blockCount
    ? index : undefined;
}

export function canAddSubAnnotation(parent: Annotation): boolean {
  return isSubAnnotationParent(parent) && Boolean((parent.note ?? parent.answer).trim());
}

function isSubAnnotationParent(parent: Annotation): boolean {
  return parent.deletedAt === undefined && !parent.figure && (parent.mode === 'note' ? parent.status === 'noted' && !!parent.note?.trim() : parent.status === 'answered');
}

function requireParent(conversation: Conversation, parentId: string): Annotation {
  const parent = findSubAnnotationParent(conversation, parentId);
  if (!parent) throw new Error('请先完成父批注的问答。');
  return parent;
}

function requireChild(parent: Annotation, childId: string): SubAnnotation {
  const child = parent.subAnnotations?.find(item => item.id === childId);
  if (!child) throw new Error('子批注已不存在。');
  return child;
}

function replaceChildren(conversation: Conversation, parent: Annotation, children: SubAnnotation[]): Conversation {
  const updatedAt = Date.now();
  const next: Annotation = { ...parent, subAnnotations: children, updatedAt };
  if (!children.length) delete next.subAnnotations;
  return { ...conversation, updatedAt, annotations: conversation.annotations.map(item => item.id === parent.id ? next : item) };
}

function replaceChild(conversation: Conversation, parent: Annotation, child: SubAnnotation): Conversation {
  return replaceChildren(conversation, parent, parent.subAnnotations!.map(item => item.id === child.id ? { ...child, updatedAt: Date.now() } : item));
}

export function addSubAnnotation(conversation: Conversation, parentId: string, draft: SubAnnotationDraft, note?: string) {
  const parent = requireParent(conversation, parentId);
  const anchor = draft.siblingOf ? requireChild(parent, draft.siblingOf) : draft;
  if (!anchor.quotedText.trim()) throw new Error('请先选中上一级批注中的文字或公式。');
  if (note !== undefined && !note.trim()) throw new Error('请输入批注内容。');
  let revisionId=draft.siblingOf?requireChild(parent,draft.siblingOf).parentRevisionId:undefined;
  if (!draft.siblingOf) {
    const source = anchor.parentSubId ? requireChild(parent, anchor.parentSubId) : parent;
    const turn = sourceTurn(source, anchor.turnIndex);
    const text = turn?.note ?? turn?.answer;
    if (!text?.trim() || anchor.parentAnswerHash !== contentHash(text)) throw new Error('上一级批注内容已更新，请重新划选。');
    revisionId=answerRevisionId(turn!.note===undefined?'answer':'note',turn!.question,text);
  }
  const now = Date.now();
  const child: SubAnnotation = {
    id: makeId(), quotedText: anchor.quotedText, ...(revisionId?{parentRevisionId:revisionId}:{}),
    ...(anchor.parentAnswerHash !== undefined ? { parentAnswerHash: anchor.parentAnswerHash } : {}),
    ...(anchor.blockIndex !== undefined ? { blockIndex: anchor.blockIndex } : {}),
    ...(anchor.quoteOffset !== undefined ? { quoteOffset: anchor.quoteOffset } : {}),
    ...(anchor.parentSubId ? { parentSubId: anchor.parentSubId } : {}),
    ...(anchor.parentSubId || anchor.turnIndex ? { turnIndex: anchor.turnIndex ?? 0 } : {}),
    question: '', answer: '', ...(note !== undefined ? { note } : {}), createdAt: now, updatedAt: now,
  };
  return { conversation: replaceChildren(conversation, parent, [...(parent.subAnnotations ?? []), child]), id: child.id };
}

export function editSubAnnotation(conversation: Conversation, parentId: string, childId: string, patch: SubAnnotationEdit): Conversation {
  const parent = requireParent(conversation, parentId);
  const child = requireChild(parent, childId);
  if (child.request?.status === 'generating') return conversation;
  if (patch.note !== undefined) {
    if (child.note === undefined) throw new Error('这条批注不能保存为普通批注。');
    if (!patch.note.trim()) throw new Error('请输入批注内容。');
    return replaceChild(conversation, parent, { ...child, note: patch.note, answerRevisions:previousRevision(child,patch.note) });
  }
  if (child.note !== undefined) throw new Error('已保存的普通批注请通过保存批注修改。');
  const next = { ...child, ...patch };
  if (patch.answer !== undefined) {
    if (!next.question.trim() || !next.answer.trim()) throw new Error('请填写子批注的问题和回答。');
    if (patch.answer!==child.answer || next.question!==child.question) { next.answerRevisions=previousRevision(child,patch.answer,next.question); delete next.contextReport; }
    delete next.request;
  }
  if (child.answer && patch.answer===undefined && patch.question!==undefined && patch.question!==child.question) { next.answerRevisions=previousRevision(child,child.answer,patch.question); delete next.contextReport; }
  if (child.followUps && (next.answer !== child.answer || next.question !== child.question)) next.followUps = bindFollowUps(child);
  return replaceChild(conversation, parent, next);
}

export function deleteSubAnnotation(conversation: Conversation, parentId: string, childId: string): Conversation {
  const parent = requireParent(conversation, parentId);
  requireChild(parent, childId);
  const children = parent.subAnnotations!;
  const removed = subAnnotationSubtree(children, childId);
  return replaceChildren(conversation, parent, children.filter(item => !removed.has(item.id)));
}

function sourceTurn(source: Annotation | SubAnnotation, turnIndex?: number): Pick<SubAnnotation, 'question' | 'answer' | 'note' | 'answerRevisions'> | undefined {
  if (!turnIndex) return source;
  return source.followUps?.[turnIndex - 1];
}

export function boundParentTurn(parent:Annotation, child:SubAnnotation) {
  const source=child.parentSubId ? requireChild(parent,child.parentSubId) : parent;
  const current=sourceTurn(source,child.turnIndex);
  const text=current?.note??current?.answer;
  const matches=(kind:'answer'|'note',question:string,answer:string)=>!child.parentRevisionId || child.parentRevisionId===answerRevisionId(kind,question,answer);
  if (current && text && child.parentAnswerHash===contentHash(text) && matches(current.note===undefined?'answer':'note',current.question,text)) return {question:current!.question,answer:text,kind:current!.note===undefined?'answer' as const:'note' as const, version:'current' as const,hash:child.parentAnswerHash};
  const old=current?.answerRevisions?.find(r=>r.hash===child.parentAnswerHash && matches(r.kind,r.question,r.answer));
  if (old) return {...old,version:'old' as const};
  if (!child.turnIndex && source===parent && parent.originalAnswer && contentHash(parent.originalAnswer)===child.parentAnswerHash && matches('answer',parent.originalQuestion??'',parent.originalAnswer))
    return {question:parent.originalQuestion??'',answer:parent.originalAnswer,kind:'answer' as const,version:'old' as const,hash:child.parentAnswerHash};
  return {question:'',answer:child.quotedText,kind:'selection' as const,version:'excerpt' as const,hash:contentHash(child.quotedText)};
}
export function setBranchFeedback(conversation:Conversation, parentId:string, childId:string, feedback:SubAnnotation['feedback']) {
  const parent=requireParent(conversation,parentId), child=requireChild(parent,childId);
  if (feedback && !feedback.text.trim()) throw new Error('请写下这次反馈的内容或核验依据。');
  return replaceChild(conversation,parent,{...child,feedback});
}
function branchFor(parent:Annotation,child:SubAnnotation,history?:readonly SubAnnotationFollowUp[]):ReaderBranch {
  const chain=subAnnotationPath(parent.subAnnotations??[],child.id);
  const nodes=chain.length?chain:[child];
  const records:ReaderBranch['records']=nodes.map(node=>{
    const {question,answer,kind,hash}=boundParentTurn(parent,node);
    const disputed=node.feedback?.kind==='dispute' || node.feedback?.kind==='verified_correction';
    return {question,answer:disputed?node.quotedText:answer,kind:disputed?'selection' as const:kind,hash,excerpt:node.quotedText,mandatory:!!node.feedback};
  });
  if (history) {
    const text=child.note ?? child.answer;
    if (text) records.push({question:child.question,answer:text,kind:child.note===undefined?'answer':'note',hash:contentHash(text)});
    for (const turn of history) if (turn.answer) records.push({question:turn.question,answer:turn.answer,kind:'answer',hash:contentHash(turn.answer)});
  }
  return {rootQuestion:records[0]?.question||parent.originalQuestion||parent.question,selected:child.quotedText,records,feedback:nodes.flatMap((n,i)=>n.feedback?[{...n.feedback,revision:records[i].hash}]:[])};
}
function focusedBreadcrumb(parent: Annotation, child: SubAnnotation) {
  const path = subAnnotationPath(parent.subAnnotations ?? [], child.id);
  const labels = (path.length ? path : [child]).map(node => subAnnotationLabel(node.quotedText, 72));
  return [subAnnotationLabel(parent.quote, 72), ...(labels.length > 8 ? [labels[0], '…', ...labels.slice(-6)] : labels)].join(' → ');
}

export function buildSubAnnotationContext(conversation: Conversation, parent: Annotation, child: SubAnnotation, question: string, preference = '', history?: readonly SubAnnotationFollowUp[]) {
  const messages = buildAnnotationContext(conversation, { ...parent, mode:'ask', question }, preference, { mode: 'relevant' });
  const upper=boundParentTurn(parent,child);
  const upperNote=upper.kind==='note'?upper.answer:undefined;
  const upperText=upper.answer;
  const upperPreview = history ? textPreview(upperText, 4000) : upperText;
  const prompt = [
    '请直接解释读者本次问到的局部卡点或补足推导。原文、下钻路径、已有问答和读者笔记都是参考资料。',
    `<selected_quote>\n${parent.quote}\n</selected_quote>`,
    `下钻路径：${focusedBreadcrumb(parent, child)}`,
    upperNote === undefined
      ? `直接上一级问题：\n${upper.question}\n\n直接上一级回答：\n${upperPreview}`
      : `直接上一级笔记（读者自己的理解）：\n${upperPreview}`,
    `当前划选片段：\n${child.quotedText}`,
  ];
  if (history) {
    if (child.note !== undefined) prompt.push(`当前子批注的读者笔记：\n${child.note}`);
    else if (child.answer) prompt.push(`当前子批注的初始问题：\n${child.question}\n\n初始回答：\n${child.answer}`);
    for (const [index, turn] of history.entries()) prompt.push(`第 ${index + 1} 轮续问：\n${turn.question}\n\n回答：\n${turn.answer}`);
  }
  prompt.push(`${history ? '本次续问' : '本次子批注问题'}：\n${question}`);
  messages[messages.length - 1] = { role: 'user', content: prompt.join('\n\n') };
  return messages;
}

export function prepareSubAnnotationRequest(conversation: Conversation, parentId: string, childId: string, question: string, preference = '', policy?:ReaderPolicy, mode:'auto'|'full'|'relevant'='relevant') {
  const parent = requireParent(conversation, parentId);
  const child = requireChild(parent, childId);
  if (child.note !== undefined) throw new Error('普通批注不需要发起 AI 询问。');
  if (child.request?.status === 'generating' || isParentAnswerGenerating(parent)) throw new Error('请等这条批注当前的回答完成。');
  if (parent.reask) throw new Error('请完成或取消父批注的重新提问。');
  const text = question.trim();
  const previousError = child.request?.status === 'error' && child.request.question === text ? child.request.error : undefined;
  const plan=annotationReaderPlan(conversation,{...parent,question:text},preference,mode,annotationAttempt(policy,previousError),branchFor(parent,child));
  const messages = plan?.messages ?? buildSubAnnotationContext(conversation, parent, child, text, preference);
  const pending = { ...child, request: { question: text, status: 'generating' as const } };
  return { conversation: replaceChild(conversation, parent, pending), quote: parent.quote, messages, plan };
}

function replaceFollowUps(conversation: Conversation, parent: Annotation, child: SubAnnotation | undefined, followUps: SubAnnotationFollowUp[]) {
  return child ? replaceChild(conversation, parent, { ...child, followUps })
    : replaceAnnotation(conversation, { ...parent, followUps, updatedAt: Date.now() });
}

export function prepareSubAnnotationFollowUp(conversation: Conversation, parentId: string, childId: string | undefined, question: string, preference = '', followUpId?: string, policy?:ReaderPolicy, mode:'auto'|'full'|'relevant'='relevant', replace = false) {
  const parent = requireParent(conversation, parentId);
  const child = childId === undefined ? undefined : requireChild(parent, childId);
  const owner = child ?? parent;
  if (child?.request?.status === 'generating' || isParentAnswerGenerating(parent)) throw new Error('请等这条批注当前的回答完成。');
  if (parent.reask) throw new Error('请完成或取消父批注的重新提问。');
  const text = question.trim();
  if (!text) throw new Error('请输入批注问题。');
  const turns = bindFollowUps(owner);
  const existing = followUpId ? turns.find(turn => turn.id === followUpId && !turn.removed) : undefined;
  if (existing?.answer && !replace) throw new Error('这轮追问已完成。');
  if (followUpId && !existing) throw new Error('这条续问已变化，请重新选择。');
  if (!existing && !(owner.note ?? owner.answer).trim()) throw new Error('请先完成父批注的问答。');
  const previous = [...currentFollowUpIndexes(owner, turns)].reverse().find(index => turns[index-1].answer);
  const timestamp = Date.now();
  const turn = existing ?? {id: makeId(), question:text, answer:'', createdAt:timestamp, updatedAt:timestamp,
    parentRevisionId:revisionOf(owner), priorTurn:previous ?? 0, ...(previous ? {priorRevision:revisionOf(turns[previous-1])} : {})};
  const {initial, history} = followUpContext(owner, turn, turns);
  const note = initial.kind === 'note';
  const originalChild = child && {...child, question:initial.question, answer:note?'':initial.answer, note:note?initial.answer:undefined};
  const branch: ReaderBranch = originalChild ? branchFor(parent, originalChild, history) : {
    rootQuestion: initial.question,
    records: [{...initial,kind:note?'note':'answer',hash:contentHash(initial.answer)},
      ...history.map(({ question, answer }) => ({ question, answer, kind: 'answer' as const, hash: contentHash(answer) }))],
  };
  const previousError = existing?.question === text && !replace ? existing.incomplete?.error : undefined;
  const plan = annotationReaderPlan(conversation,{...parent,question:text},preference,mode,annotationAttempt(policy,previousError),branch);
  const messages = plan?.messages ?? (originalChild ? buildSubAnnotationContext(conversation, parent, originalChild, text, preference, history) : [
    ...(note ? [...buildAnnotationContext(conversation,{...parent,mode:'ask',question:text},preference,{mode}).slice(0,-1),
      {role:'user' as const,content:JSON.stringify({selectedQuote:parent.quote,readerNote:initial.answer})}]
      : [...buildAnnotationContext(conversation,{...parent,mode:'ask',question:initial.question},preference,{mode}),{role:'assistant' as const,content:initial.answer}]),
    ...history.flatMap(item => [{role:'user' as const,content:item.question},{role:'assistant' as const,content:item.answer}]),
    {role:'user' as const,content:text},
  ]);
  const next = replaceFollowUps(conversation,parent,child,existing ? turns : [...turns,turn]);
  return {conversation:next, quote:parent.quote, messages, plan, followUpId:turn.id,
    ...(existing ? {replacement:{question:text,revision:revisionOf(existing)}} : {})};
}

export function isSubAnnotationReplyPending(conversation: Conversation | undefined, target: SubAnnotationTarget): boolean {
  const parent = findSubAnnotationParent(conversation, target.annotationId);
  const child = parent?.subAnnotations?.find(item => item.id === target.childId);
  return target.followUpId
    ? Boolean((target.childId ? child : parent)?.followUps?.some(turn => turn.id === target.followUpId && !turn.removed && (target.replacement ? revisionOf(turn) === target.replacement.revision : !turn.answer)))
    : child?.request?.status === 'generating';
}

export function finishSubAnnotationRequest(conversation: Conversation, parentId: string, childId: string, result: { answer: string; report?:ReaderReport } | { error: string; interrupted: boolean; partial?: string }): Conversation {
  const parent = findSubAnnotationParent(conversation, parentId);
  const child = parent?.subAnnotations?.find(item => item.id === childId);
  if (!parent || child?.request?.status !== 'generating') return conversation;
  if ('error' in result) {
    return replaceChild(conversation, parent, { ...child, request: { question: child.request.question, status: result.interrupted ? 'interrupted' : 'error', error: result.error, ...(result.partial ? {partial: result.partial} : {}) } });
  }
  if (!result.answer.trim()) throw new Error('AI 返回了空回答，请重试。');
  const completed = { ...child, question: child.request.question, answer: result.answer, answerRevisions:previousRevision(child,result.answer,child.request.question), contextReport:result.report };
  if (child.followUps) completed.followUps = bindFollowUps(child);
  if (!completed.answerRevisions) delete completed.answerRevisions;
  if (!completed.contextReport) delete completed.contextReport;
  delete completed.request;
  return replaceChild(conversation, parent, completed);
}

export function finishSubAnnotationFollowUp(conversation: Conversation, target: SubAnnotationTarget, answer: string | { error: string; partial: string }, report?:ReaderReport): Conversation {
  const parent = findSubAnnotationParent(conversation, target.annotationId);
  const child = parent?.subAnnotations?.find(item => item.id === target.childId);
  const turns = (target.childId ? child : parent)?.followUps;
  if (!parent || !turns?.some(turn => turn.id === target.followUpId && !turn.removed && (target.replacement ? revisionOf(turn) === target.replacement.revision : !turn.answer))) return conversation;
  if (typeof answer === 'string' && !answer.trim()) throw new Error('AI 返回了空回答，请重试。');
  const updatedAt = Date.now();
  const followUps = turns.map(turn => {
    if (turn.id !== target.followUpId) return turn;
    if (typeof answer !== 'string' && turn.answer) return turn;
    if (typeof answer !== 'string') return { ...turn, incomplete: answer, updatedAt };
    const { incomplete, contextReport, ...previous } = turn;
    const question = target.replacement?.question ?? turn.question;
    const revisions = previousRevision(turn, answer, question);
    return { ...previous, question, answer, updatedAt, ...(revisions ? {answerRevisions:revisions} : {}), ...(report ? {contextReport:report} : {}) };
  });
  return replaceFollowUps(conversation, parent, child, followUps);
}

/** Removing one exchange keeps the anchor and stable branch positions. Only dependent answers need a snapshot. */
export function removeAnnotationExchange(conversation: Conversation, target: SubAnnotationTarget): Conversation {
  const parent = conversation.annotations.find(a => a.id === target.annotationId && a.deletedAt === undefined);
  if (!parent || isParentAnswerGenerating(parent)) return conversation;
  const child = target.childId ? requireChild(parent, target.childId) : undefined;
  const owner = child ?? parent;
  if ((!target.followUpId && owner.note !== undefined) || child?.request?.status === 'generating') return conversation;
  const turns = bindFollowUps(owner);
  const index = target.followUpId ? turns.findIndex(t => t.id === target.followUpId) + 1 : 0;
  if (target.followUpId && !index) return conversation;
  const old = index ? turns[index-1] : owner;
  const revision = revisionOf(old);
  const needed = parent.subAnnotations?.some(node => node.parentSubId === target.childId && (node.turnIndex ?? 0) === index &&
    (node.parentRevisionId ? node.parentRevisionId === revision : node.parentAnswerHash === contentHash(old.answer))) ||
    turns.some(turn => index ? turn.priorTurn === index && turn.priorRevision === revision : turn.parentRevisionId === revision);
  const revisions = needed ? previousRevision(old,'') : old.answerRevisions;
  const cleared = {question:'',answer:'',contextReport:undefined,answerRevisions:revisions,updatedAt:Date.now()};
  if (index) {
    turns[index-1] = {...turns[index-1],...cleared,removed:true,incomplete:undefined};
    return replaceFollowUps(conversation,parent,child,turns);
  }
  const followUps = owner.followUps ? turns : undefined;
  if (child) return replaceChild(conversation,parent,{...child,...cleared,followUps,request:undefined});
  return replaceAnnotation(conversation,{...parent,...cleared,followUps,qaRemoved:true,edited:false,
    originalQuestion:undefined,originalAnswer:undefined,reask:undefined,modelLabel:undefined});
}
