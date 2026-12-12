import { contentHash } from './context-pool';
import type { Annotation, SubAnnotation, SubAnnotationFollowUp } from './types';
import { readReaderReport, type ReaderReport, type AnswerRevision } from './reader-report';

interface AnswerOwner { contextReport?:ReaderReport; question:string; answer:string; note?:string; answerRevisions?:AnswerRevision[] }
export const answerRevisionId=(kind:'answer'|'note',question:string,text:string)=>contentHash(JSON.stringify([kind,question,text]));
type Owner = Annotation | SubAnnotation;
export const revisionOf = (value: Pick<AnswerOwner, 'question'|'answer'|'note'> & {kind?:'answer'|'note'}) =>
  answerRevisionId(value.note !== undefined ? 'note' : value.kind ?? 'answer', value.question, value.note ?? value.answer);
export const unknownRevision = contentHash('unbound legacy follow-up');
const originalBinding = (owner: Owner) => owner.answerRevisions?.length && !('conversationId' in owner) ? unknownRevision : revisionOf(owner);

export function followUpsForAnswer(owner: Owner, question = owner.question, answer = owner.note ?? owner.answer, kind: 'answer'|'note' = owner.note === undefined ? 'answer' : 'note') {
  const revision = answerRevisionId(kind, question, answer);
  return (owner.followUps ?? []).filter(turn => !turn.removed && (turn.parentRevisionId ?? originalBinding(owner)) === revision);
}

/** Pin legacy sequence positions before the first change. Positions are never compacted. */
export function bindFollowUps(owner: Owner): SubAnnotationFollowUp[] {
  const last = new Map<string, {index: number; turn: SubAnnotationFollowUp}>();
  return (owner.followUps ?? []).map((turn, index) => {
    const parentRevisionId = turn.parentRevisionId ?? originalBinding(owner);
    const previous = parentRevisionId === unknownRevision ? undefined : last.get(parentRevisionId);
    const bound = turn.priorTurn !== undefined ? turn : { ...turn, parentRevisionId, priorTurn: previous?.index ?? 0,
      ...(previous ? {priorRevision: revisionOf(previous.turn)} : {}) };
    if (turn.answer && !turn.removed) last.set(parentRevisionId, {index:index+1, turn});
    return bound;
  });
}

export function answerAtRevision(owner: AnswerOwner, revision?: string): {question:string; answer:string; kind?:'note'|'answer'} | undefined {
  if (revision && (owner.note ?? owner.answer) && revisionOf(owner) === revision) {
    return owner.note === undefined ? {question:owner.question,answer:owner.answer} : {question:owner.question,answer:owner.note,kind:'note'};
  }
  return owner.answerRevisions?.find(answer => revisionOf(answer) === revision);
}

/** Only the versions this turn actually saw, in chronological order. */
export function followUpContext(owner: Owner, turn: SubAnnotationFollowUp, turns = bindFollowUps(owner)) {
  const initial = turn.parentRevisionId === unknownRevision ? {question:'',answer:''} : answerAtRevision(owner, turn.parentRevisionId);
  if (!initial) throw new Error('这轮追问的原始回答版本不可用。');
  const history: SubAnnotationFollowUp[] = [];
  let item = turn;
  let limit = turns.findIndex(t => t.id === turn.id) + 1 || turns.length + 1;
  while (item.priorTurn) {
    const index = item.priorTurn;
    const previous = turns[index-1];
    const snapshot = previous && answerAtRevision(previous, item.priorRevision);
    if (index >= limit || !snapshot) throw new Error('这轮追问所依赖的历史版本不可用。');
    history.push({...previous, question:snapshot.question, answer:snapshot.answer});
    item = previous; limit = index;
  }
  return { initial, history: history.reverse() };
}

export function currentFollowUpIndexes(owner: Owner, turns: SubAnnotationFollowUp[]) {
  const revision = revisionOf(owner);
  const current = new Set<number>();
  turns.forEach((turn, index) => {
    if (turn.parentRevisionId !== revision || turn.removed) return;
    if (turn.priorTurn && (!current.has(turn.priorTurn) || revisionOf(turns[turn.priorTurn-1]) !== turn.priorRevision)) return;
    current.add(index+1);
  });
  return current;
}
export function previousRevision(source:AnswerOwner, nextText:string,nextQuestion=source.question) {
  const text=source.note??source.answer;
  if (!text || (text===nextText && source.question===nextQuestion)) return source.answerRevisions;
  const hash=contentHash(text);
  if (source.answerRevisions?.some(r=>r.hash===hash && r.question===source.question)) return source.answerRevisions;
  return [...(source.answerRevisions??[]),{hash,question:source.question,answer:text,...(source.contextReport?{contextReport:source.contextReport}:{}),kind:source.note===undefined?'answer' as const:'note' as const}];
}
export function readRevisions(value:unknown):AnswerRevision[] {
  if (!Array.isArray(value) || !value.every(r=>r && typeof r==='object' && Object.keys(r).every(k=>['hash','question','answer','kind','contextReport'].includes(k)) && typeof r.answer==='string' && r.answer && typeof r.question==='string' && ['note','answer'].includes(r.kind) && contentHash(r.answer)===r.hash)) throw new Error('历史回答版本无效。');
  for (const r of value) if (r.contextReport!==undefined) readReaderReport(r.contextReport);
  return value;
}
