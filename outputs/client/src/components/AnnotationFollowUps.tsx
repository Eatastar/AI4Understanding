import { AnnotationStar } from './AnnotationStar';
import { AnnotationInput } from './AnnotationInput';
import { VoiceInputButton } from './VoiceInputButton';
import { useCallback, useContext, useRef, useState, useMemo, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { LoaderCircle, RotateCcw, Send, Square } from 'lucide-react';
import type { Annotation, SubAnnotation, SubAnnotationFollowUp } from '../domain/types';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { t } from '../i18n/locale';
import { AnnotationActions } from './AnnotationActions';
import { boundParentTurn } from '../domain/sub-annotations';
import { answerRevisionId, bindFollowUps, currentFollowUpIndexes, revisionOf } from '../domain/answer-revisions';
import { MathMarkdown } from './MathMarkdown';
import { CitedAnswer } from './ReaderSources';

// Unsent text belongs to this window and this specific answer. Never put it
// into the saved annotation, a model request, or a new answer's composer.
function useFollowUpDraft(annotation: Annotation, owner: Annotation | SubAnnotation) {
  const drafts = useContext(AnnotationActions)?.followUpDrafts;
  const key = useMemo(() => JSON.stringify([
    annotation.conversationId, annotation.messageId, annotation.versionId, annotation.id, owner.id, revisionOf(owner),
  ]), [annotation.conversationId, annotation.messageId, annotation.versionId, annotation.id,
    owner.id, owner.question, owner.answer, owner.note]);
  const [current, setCurrent] = useState<{key:string; text:string}>();
  const value = current?.key === key ? current.text : drafts?.get(key) ?? '';
  const change = (text: string) => {
    if (text) drafts?.set(key, text);
    else drafts?.delete(key);
    setCurrent({ key, text });
  };
  return [value, change, key] as const;
}

export function useAnnotationStream(id?: string) {
  const streams = useContext(AnnotationActions)?.streams;
  const subscribe = useCallback((listener: () => void) => streams?.subscribe(id, listener) ?? (() => {}), [streams, id]);
  return useSyncExternalStore(subscribe, () => streams?.get(id));
}

export function StreamingAnswer({ answer }: { answer: string }) {
  return answer ? <MathMarkdown streaming>{answer}</MathMarkdown>
    : <div className="sub-annotation-waiting" role="status"><LoaderCircle size={13} className="annotation-spin" />{t('正在回答')}</div>;
}

export function ExchangeControls({ onEdit, onRegenerate, onDelete, disabled }: {
  onEdit: () => void; onRegenerate: () => void; onDelete: () => void; disabled?: boolean;
}) {
  return <details className="exchange-controls"><summary>{t('问答操作')}</summary><div>
    <button type="button" disabled={disabled} onClick={onEdit}>{t('修改问题')}</button>
    <button type="button" disabled={disabled} onClick={onRegenerate}>{t('重新生成回答')}</button>
    <button type="button" disabled={disabled} onClick={onDelete}>{t('删除这条问答')}</button>
  </div></details>;
}
export function FollowUpTurns({ annotation, childId, turns, stream, renderAnswer, onRetry, disabled }: {
  annotation: Annotation;
  childId?: string;
  turns?: readonly SubAnnotationFollowUp[];
  stream?: ReturnType<typeof useAnnotationStream>;
  renderAnswer?: (turn: SubAnnotationFollowUp, index: number) => ReactNode;
  onRetry?: (turn: SubAnnotationFollowUp) => void;
  disabled?: boolean;
}) {
  const actions = useContext(AnnotationActions);
  const [edit, setEdit] = useState<{id:string; question:string}>();
  const owner = childId ? annotation.subAnnotations?.find(node => node.id === childId) : annotation;
  const focus = actions?.sourceTurn;
  useLayoutEffect(() => {
    if (!focus?.turnId || focus.ownerId !== owner?.id || !turns?.some(turn=>turn.id===focus.turnId)) return;
    const row = document.querySelector<HTMLElement>('[data-follow-up-id="'+CSS.escape(focus.turnId)+'"]');
    if (!row) return;
    const hit=focus.answerRevisionId && row.querySelector<HTMLElement>('[data-turn-revision="'+CSS.escape(focus.answerRevisionId)+'"]') || row;
    for (let parent=hit.parentElement;parent;parent=parent.parentElement) if (parent instanceof HTMLDetailsElement) parent.open=true;
    hit.scrollIntoView({block:'nearest'}); hit.focus({preventScroll:true}); actions?.clearSourceTurn();
  },[focus,owner?.id,turns,actions]);
  const currentIds = useMemo(() => {
    if (!owner) return new Set<string>();
    const bound = bindFollowUps(owner);
    return new Set([...currentFollowUpIndexes(owner,bound)].map(index => bound[index-1].id));
  },[owner]);
  function send(turn: SubAnnotationFollowUp, question: string) {
    if (actions?.askInAnnotation(annotation,{childId,followUp:true,question,retryId:turn.id,replace:true})) setEdit(undefined);
  }
  return turns?.map((turn, index) => !turn.removed && <div className="sub-annotation-turn" key={turn.id} data-follow-up-id={turn.id}
    data-streaming={stream?.target.followUpId === turn.id || undefined} tabIndex={-1}>
    {!currentIds.has(turn.id) && <small>{t('依赖旧版回答')}</small>}
    <p className="sub-annotation-question">{turn.question} {actions?.toggleStar && <AnnotationStar active={turn.starred} onToggle={()=>actions.toggleStar?.(annotation,childId,turn.id)}/>}</p>
    {turn.answer ? <CitedAnswer annotation={annotation} report={turn.contextReport} answer={turn.answer}>
      {renderAnswer ? renderAnswer(turn, index) : <MathMarkdown>{turn.answer}</MathMarkdown>}
    </CitedAnswer> : stream?.target.followUpId === turn.id ? <StreamingAnswer answer={stream.answer} /> : <div className="sub-annotation-retry">
      <span>{t(turn.incomplete?.error || '这次回答未完成。')}</span>
      {turn.incomplete?.partial && <MathMarkdown>{turn.incomplete.partial}</MathMarkdown>}
      {onRetry && <button type="button" className="annotation-text-button" disabled={disabled || !!stream}
        onClick={() => onRetry(turn)}><RotateCcw size={12} />{t('重试原问题')}</button>}
    </div>}
    {turn.answer && stream?.target.followUpId === turn.id && <StreamingAnswer answer={stream.answer}/>}
    {actions && (edit?.id === turn.id ? <form className="exchange-edit" onSubmit={event => { event.preventDefault(); send(turn,edit.question); }}>
      <AnnotationInput autoFocus aria-label={t('修改问题')} value={edit.question} onText={question=>setEdit({id:turn.id,question})}/>
      <button type="button" onClick={()=>setEdit(undefined)}>{t('取消')}</button><button type="submit" disabled={disabled || !!stream || !edit.question.trim()}>{t('发送并替换')}</button>
    </form> : <ExchangeControls disabled={disabled || !!stream} onEdit={()=>setEdit({id:turn.id,question:turn.question})}
      onRegenerate={()=>send(turn,turn.question)} onDelete={()=>actions.removeExchange(annotation,childId,turn.id)}/>)}
    {turn.answer && actions?.toWiki && <button type="button" className="annotation-text-button" disabled={disabled}
      onClick={()=>actions.toWiki?.(annotation.conversationId,annotation.messageId,annotation.versionId,undefined,annotation,childId,turn.id)}>{t('整理到 Wiki')}</button>}
    {!!turn.answerRevisions?.length && <details className="reader-sources"><summary>{t('历史回答')}</summary>{turn.answerRevisions.map(r=><div key={r.hash+r.question} data-turn-revision={answerRevisionId(r.kind,r.question,r.answer)} tabIndex={-1}><strong>{r.question}</strong><MathMarkdown>{r.answer}</MathMarkdown></div>)}</details>}
  </div>);
}

export function PreviousBranchLinks({annotation, childId}: {annotation:Annotation; childId?:string}) {
  const actions = useContext(AnnotationActions);
  const links = useMemo(() => {
    const owner = childId ? annotation.subAnnotations?.find(c=>c.id===childId) : annotation;
    if (!owner) return [];
    const turns = bindFollowUps(owner), current = currentFollowUpIndexes(owner,turns);
    return (annotation.subAnnotations ?? []).filter(child=>child.parentSubId === childId &&
      (boundParentTurn(annotation,child).version !== 'current' || !!child.turnIndex && !current.has(child.turnIndex)));
  },[annotation,childId]);
  if (!links.length || !actions) return null;
  return <div className="previous-branch-links"><small>{t('旧版回答上的子批注')}</small>{links.map(node=>
    <button type="button" className="annotation-text-button" key={node.id} data-sub-annotation-marker={node.id}
      onClick={()=>actions.dispatchWindow({type:'open-child',ownerId:annotation.id,parentId:childId ?? annotation.id,id:node.id})}>{node.question || node.quotedText}</button>)}</div>;
}

export function FollowUpComposer({ annotation, owner = annotation, onSend, onStop, disabled }: {
  annotation: Annotation; owner?: Annotation | SubAnnotation;
  onSend: (question: string) => boolean; onStop?: () => void; disabled?: boolean;
}) {
  // Editing this field should not render the entire conversation above it.
  const [value, onChange, key] = useFollowUpDraft(annotation, owner);
  const composing = useRef(false);
  const [dictating, setDictating] = useState(false);
  const canSend = !disabled && !dictating && !onStop && !!value.trim();
  const submit = () => { if (canSend && !composing.current && onSend(value)) onChange(''); };
  return <form className="sub-annotation-composer" onSubmit={event => { event.preventDefault(); submit(); }}>
    <AnnotationInput key={key} data-voice-input rows={1} value={value} aria-label={t('继续追问…')} placeholder={t('继续追问，或直接说哪里需要纠正…')}
      onText={onChange} onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
        if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey
          || event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
        event.preventDefault(); if (!event.repeat) submit();
      }} />
    {!onStop && <VoiceInputButton disabled={disabled} onActive={setDictating} />}
    {onStop ? <button type="button" className="annotation-icon-button" aria-label={t('停止回答')} title={t('停止回答')} onClick={onStop}><Square size={13} /></button>
      : <button type="submit" data-reader-send className="annotation-icon-button sub-annotation-send" {...confirmShortcut} disabled={!canSend}
        aria-label={t('发送')} title={t('发送')}><Send size={15} /></button>}
  </form>;
}
