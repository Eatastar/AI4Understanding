import { AnnotationStar, AnnotationStarScope } from './AnnotationStar';
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { BookmarkPlus, CornerDownRight, GripHorizontal, MessageSquareQuote, Pencil, Plus, RotateCcw, Send, Square, Trash2, X } from 'lucide-react';
import { canReferenceSubAnnotation } from '../domain/chat-references';
import type { ChildAnnotationWindow } from '../domain/companion-view';
import { groupSubAnnotations } from '../domain/sub-annotation-tree';
import { boundParentTurn, type SubAnnotationAnchor } from '../domain/sub-annotations';
import type { Annotation, SubAnnotation } from '../domain/types';
import { useInlineMathOverflow } from '../hooks/useInlineMathOverflow';
import { useStreamingScroll } from '../hooks/useStreamingScroll';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { subAnnotationMarker, useCompanionPosition } from '../hooks/useCompanionPosition';
import { t } from '../i18n/locale';
import { CitedAnswer, BranchSource, AnswerHistory, AnnotationSelectionSource } from './ReaderSources';
import { AnnotationActions } from './AnnotationActions';
import { AnnotationAnswerBody } from './AnnotationAnswerBody';
import { useAnnotationTranslation } from './Translation';
import { ExchangeControls, PreviousBranchLinks, FollowUpComposer, FollowUpTurns, StreamingAnswer, useAnnotationStream, useFollowUpDraft } from './AnnotationFollowUps';
import type { SubAnnotationMarker } from '../hooks/useSubAnnotationHighlights';
import { bindFollowUps, followUpsForAnswer, unknownRevision } from '../domain/answer-revisions';
import { KnowledgeCardActions } from './KnowledgeBase';
import { MathMarkdown } from './MathMarkdown';
import { AnnotationWindowTitle, MovableAnnotationPopup } from './MovableAnnotationPopup';
import type { PopupRect } from './popup-position';
import './sub-annotation-card.css';
import { VoiceInputButton } from './VoiceInputButton';

interface CompanionProps {
  annotation: Annotation;
  parentCard: RefObject<HTMLElement | null>;
  parentRect: PopupRect;
  parentId: string;
  level: number;
  disabled?: boolean;
  onReferenceToChat?: (childId: string) => void;
}

export function SubAnnotationWindows(props: CompanionProps) {
  const actions = useContext(AnnotationActions);
  return actions?.childWindows.get(props.parentId)?.map(selection =>
    <SubAnnotationCard key={selection.key} {...props} selection={selection} />);
}

function SubAnnotationCard({ annotation, parentCard, parentRect, parentId, level, selection, disabled, onReferenceToChat }: CompanionProps & { selection: ChildAnnotationWindow }) {
  const actions = useContext(AnnotationActions)!;
  const titleId = useId();
  const popup = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const lastArrow = useRef(23);
  const child = annotation.subAnnotations?.find(node => node.id === selection.id);
  const [reading] = useState(() => !selection.draft && !!(child?.note || child?.answer || child?.followUps?.length));
  const { position, side, arrowTop, move } = useCompanionPosition(parentRect, parentCard, popup, selection.id, reading);
  const quote = selection.draft?.quotedText ?? child?.quotedText;
  const { setHoveredChild } = actions;
  useEffect(() => () => setHoveredChild(selection.id, annotation.id, false), [setHoveredChild, selection.id, annotation.id]);
  if (!quote) return null;

  const close = () => {
    actions.dispatchWindow({ type: 'close', ids: [selection.id] });
    const parent = parentCard.current;
    const focus = !selection.draft && subAnnotationMarker(parent, selection.id) || parent?.querySelector<HTMLElement>('.annotation-card-header');
    focus?.focus({ preventScroll: true });
  };
  const hover = (hovered: boolean) => setHoveredChild(selection.id, annotation.id, hovered);
  const addSibling = () => {
    if (!child) return;
    const { id, quotedText, blockIndex, quoteOffset, parentAnswerHash, parentSubId, turnIndex } = child;
    actions.dispatchWindow({
      type: 'open-child', ownerId: annotation.id, parentId, id: crypto.randomUUID(),
      draft: { siblingOf: id, quotedText, blockIndex, quoteOffset, parentAnswerHash, parentSubId, turnIndex },
    });
  };
  if (arrowTop !== undefined) lastArrow.current = arrowTop;

  return <MovableAnnotationPopup popupRef={popup} id={`annotation-window-${selection.id}`} style={{ ...position, zIndex: actions.windowOrder.get(selection.id) }} className="sub-annotation-popup"
    isolateKeys onMove={move} onActivate={() => actions.dispatchWindow({ type: 'raise', id: selection.id })}
    renderAttached={rect => <SubAnnotationWindows annotation={annotation} parentCard={card} parentRect={rect} parentId={selection.id}
      level={level + 1} disabled={disabled} onReferenceToChat={onReferenceToChat} />}>
    <span className="sub-annotation-arrow" data-side={side} data-visible={arrowTop !== undefined}
      style={{ top: arrowTop ?? lastArrow.current }} aria-hidden="true" />
    <section ref={card} className="sub-annotation-card" role="dialog" aria-modal="false" aria-labelledby={titleId}
      data-sub-annotation={selection.id} data-docked={side !== 'free'} onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)}>
      <header className="annotation-card-header sub-annotation-card-header" tabIndex={0} aria-label={t('批注标题栏，可拖动或使用方向键移动')}>
        <GripHorizontal size={13} className="annotation-drag-icon" aria-hidden="true" />
        <span className="annotation-color-dot" style={{ background: annotation.color }} aria-hidden="true" />
        <div className="sub-annotation-heading">
          <button type="button" className="sub-annotation-parent-link" title={t('定位上一级批注')} aria-label={t('定位上一级批注')}
            onClick={() => { actions.dispatchWindow({ type: 'raise', id: parentId }); parentCard.current?.querySelector<HTMLElement>('.annotation-card-header')?.focus({preventScroll:true}); }}><CornerDownRight size={14}/></button>
          <AnnotationWindowTitle id={titleId} level={level} />
        </div>
        <div className="sub-annotation-card-header-actions">
          {child && <button type="button" className="annotation-icon-button" disabled={disabled}
            title={t('新增同位置批注')} aria-label={t('新增同位置批注')} onClick={addSibling}><Plus size={14} /></button>}
          {child && <button type="button" className="annotation-icon-button" data-reader-delete title={t('删除子批注及其下级')} aria-label={t('删除子批注')}
            onClick={() => actions.deleteChild(annotation, child.id)}><Trash2 size={14} /></button>}
          <button type="button" data-reader-close className="annotation-icon-button" aria-label={t('关闭子批注')} title={t('关闭子批注')} onClick={close}><X size={16} /></button>
        </div>
      </header>
      <SubAnnotationConversation key={selection.id} annotation={annotation} selection={selection} child={child}
        quote={quote} disabled={disabled} onCancelDraft={close} onReferenceToChat={onReferenceToChat} />
    </section>
  </MovableAnnotationPopup>;
}

type Editor = { kind: 'reask'; question: string } | { kind: 'edit'; question: string; answer: string } | { kind: 'note'; note: string };

function SubAnnotationConversation({ annotation, selection, child, quote, disabled, onCancelDraft, onReferenceToChat }: {
  annotation: Annotation;
  selection: ChildAnnotationWindow;
  child?: SubAnnotation;
  quote: string;
  disabled?: boolean;
  onCancelDraft: () => void;
  onReferenceToChat?: (childId: string) => void;
}) {
  const actions = useContext(AnnotationActions)!;
  const saveKnowledge = useContext(KnowledgeCardActions);
  const [draftText, setDraftText] = useState(child?.answer ? '' : child?.question ?? '');
  const [draftMode, setDraftMode] = useState<'ask' | 'note'>('ask');
  const [editor, setEditor] = useState<Editor | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const translating = useAnnotationTranslation(scroll, selection.id);
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const [dictating, setDictating] = useState(false);
  const stream = useAnnotationStream(child?.id);
  const legacyTurns = useMemo(() => child && bindFollowUps(child).filter(turn=>turn.parentRevisionId===unknownRevision && !turn.removed),[child]);
  const request = child?.request;
  const isNote = child?.note !== undefined;
  const saved = !!child && canReferenceSubAnnotation(child);
  const [followUp, setFollowUp] = useFollowUpDraft(annotation, saved ? child : undefined);
  const singleStar = child && actions.toggleStar && <AnnotationStar active={child.starred} onToggle={()=>actions.toggleStar?.(annotation,child.id)}/>;
  const showStarScope = child && actions.setStars && (saved || child.request || child.followUps?.length || annotation.subAnnotations?.some(node=>node.parentSubId===child.id));
  const answered = saved && !isNote;
  const pending = Boolean(stream || request?.status === 'generating');
  useStreamingScroll(scroll, pending, selection.id);
  const firstError = !stream && request && request.status !== 'generating' ? request : undefined;
  const writingNote = editor?.kind === 'note' || !!selection.draft && draftMode === 'note';
  const value = editor?.kind === 'note' ? editor.note : editor?.question ?? (saved ? followUp : draftText);
  const scope = annotation.subAnnotations;
  const childWindows = actions.childWindows.get(selection.id);
  const openMarkers = useMemo(() => new Set(childWindows?.map(window => window.id)), [childWindows]);
  useInlineMathOverflow(scroll, '.annotation-markdown .katex');

  const nested = useMemo(() => {
    const markers = new Map<number, SubAnnotationMarker[]>();
    if (!child) return markers;
    const completeTurns = new Set([0]);
    child.followUps?.forEach((turn, index) => { if (turn.answer) completeTurns.add(index + 1); });
    const last = [...completeTurns].at(-1)!;
    const drafts = childWindows?.flatMap(window => window.draft ? [{ ...window.draft, id: window.id }] : []) ?? [];
    for (const node of [...(groupSubAnnotations(scope ?? []).get(child.id) ?? []).filter(node=>boundParentTurn(annotation,node).version === 'current'), ...drafts]) {
      const turn = node.turnIndex ?? 0;
      const matches = completeTurns.has(turn);
      const index = matches ? turn : last;
      const list = markers.get(index) ?? [];
      list.push(matches ? node : { ...node, blockIndex: undefined, missingSourceTurn: true });
      markers.set(index, list);
    }
    return markers;
  }, [annotation, child, scope, childWindows]);

  useLayoutEffect(() => {
    if (selection.draft || editor || !saved && !pending && !firstError) input.current?.focus({ preventScroll: true });
  }, [selection.draft, Boolean(editor), saved, pending, Boolean(firstError), writingNote]);

  const submit = () => {
    if (dictating) return;
    if (disabled || pending || composing.current || !value.trim()) return;
    if (writingNote) {
      const accepted = selection.draft
        ? actions.saveChildNote(annotation, selection.id, selection.draft, value)
        : actions.editChild(annotation, selection.id, { note: value });
      if (accepted) setEditor(null);
      return;
    }
    if (editor?.kind === 'edit') {
      if (editor.answer.trim() && actions.editChild(annotation, selection.id, { question: value, answer: editor.answer })) setEditor(null);
      return;
    }
    const accepted = saved && !editor
      ? actions.askInAnnotation(annotation, { childId: selection.id, question: value, followUp: true })
      : actions.askInAnnotation(annotation, { childId: selection.id, question: value, draft: selection.draft });
    if (accepted) {
      if (saved && !editor) setFollowUp('');
      else setDraftText('');
      setEditor(null);
    }
  };
  const changeText = (text: string) => {
    if (editor?.kind === 'note') setEditor({ kind: 'note', note: text });
    else if (editor) setEditor({ ...editor, question: text });
    else setDraftText(text);
  };

  const drill = (anchor: SubAnnotationAnchor, turnIndex: number) => {
    if (!child) return;
    actions.dispatchWindow({ type: 'open-child', ownerId: annotation.id, parentId: child.id, id: crypto.randomUUID(),
      draft: { ...anchor, parentSubId: child.id, turnIndex } });
  };
  const renderBody = (answer: string, turnIndex: number, plainText = false, selectable = true) => <AnnotationAnswerBody answer={answer} color={annotation.color} plainText={plainText}
    markers={nested.get(turnIndex)} openMarkers={openMarkers} emphasizedMarker={actions.hoveredChild?.id}
    onOpenMarker={id => actions.dispatchWindow({ type: 'open-child', ownerId: annotation.id, parentId: selection.id, id })}
    onStage={!disabled && actions.stageSelection ? quote =>
      actions.stageSelection?.(annotation.conversationId, annotation.messageId, annotation.versionId, {quote}, annotation, selection.id) : undefined}
    onSelect={selectable && answer.trim() && !disabled ? anchor => drill(anchor, turnIndex) : undefined} />;
  const retryFirst = () => {
    if (firstError) actions.askInAnnotation(annotation, { childId: selection.id, question: firstError.question });
  };
  const showComposer = !!editor || !isNote && (answered || !pending && !firstError);
  const prompt = writingNote ? '写下你的批注…' : answered && !editor ? '继续追问，或直接说哪里需要纠正…' : '这一步哪里还没看懂？';
  const inputLabel = writingNote ? '普通批注正文' : answered && !editor ? '继续追问…' : '子批注问题';
  const submitLabel = editor?.kind === 'edit' || editor?.kind === 'note' ? '保存修改' : writingNote ? '保存批注' : '发送';

  return <>
    <div ref={scroll} className="sub-annotation-scroll" data-translating={translating || undefined}>
      <AnnotationSelectionSource label={t('查看上级选段')}>
        <blockquote className="sub-annotation-excerpt" aria-label={t('子批注选段')}><MathMarkdown>{quote}</MathMarkdown></blockquote>
      </AnnotationSelectionSource>
      {child && <BranchSource annotation={annotation} child={child}/>}
      {selection.draft && <div className="annotation-mode-switch sub-annotation-mode" role="group" aria-label={t('批注类型')}>
        <button type="button" aria-pressed={draftMode === 'ask'} onClick={() => setDraftMode('ask')}>{t('追问这句话')}</button>
        <button type="button" aria-pressed={draftMode === 'note'} onClick={() => setDraftMode('note')}>{t('只写批注')}</button>
      </div>}
      {child?.note !== undefined && <div className="sub-annotation-turn"><div className="annotation-section-label">{t('我的批注')} {singleStar}</div>{renderBody(child.note, 0, true)}</div>}
      {child?.answer && <div className="sub-annotation-turn">
        <p className="sub-annotation-question">{child.question} {singleStar}</p>
        <CitedAnswer key={child.contextReport?.requestId} annotation={annotation} report={child.contextReport} answer={child.answer}>{renderBody(child.answer, 0)}</CitedAnswer>
      </div>}
      {child && <AnswerHistory annotation={annotation} ownerId={child.id} revisions={child.answerRevisions ?? []} renderFollowUps={(q,a,kind) =>
        <FollowUpTurns annotation={annotation} childId={child.id} turns={followUpsForAnswer(child,q,a,kind)} stream={stream} disabled={disabled || pending}
          renderAnswer={turn=>renderBody(turn.answer,(child.followUps?.findIndex(t=>t.id===turn.id) ?? -1)+1,false,false)}/>}/>}
      <FollowUpTurns annotation={annotation} childId={child?.id} turns={child && followUpsForAnswer(child)} stream={stream} disabled={disabled || pending}
        renderAnswer={turn => renderBody(turn.answer,(child?.followUps?.findIndex(t=>t.id===turn.id) ?? -1)+1)} onRetry={turn => {
          actions.askInAnnotation(annotation, { childId: selection.id, question: turn.question, followUp: true, retryId: turn.id });
        }} />
      {!!legacyTurns?.length && <details className="reader-sources"><summary>{t('早期追问（上级版本未记录）')}</summary>
        <FollowUpTurns annotation={annotation} childId={child?.id} turns={legacyTurns} stream={stream} disabled={disabled || pending}/></details>}
      {child && <PreviousBranchLinks annotation={annotation} childId={child.id}/>}
      {child && !child.answer && child.answerRevisions?.length && !firstError ? <small>{t('这条问答已移除，原选区已保留。')}</small> : null}
      {pending && !stream?.target.followUpId && request && <div className="sub-annotation-turn">
        <p className="sub-annotation-question">{request.question} {!saved && singleStar}</p>
        <StreamingAnswer answer={stream?.answer ?? ''} />
      </div>}
      {firstError && !editor && <div className="sub-annotation-retry">
        <p className="sub-annotation-question">{firstError.question} {!saved && singleStar}</p><span>{t(firstError.error || '这次回答未完成。')}</span>
        {firstError.partial && <MathMarkdown>{firstError.partial}</MathMarkdown>}
        <button type="button" className="annotation-text-button" disabled={disabled} onClick={retryFirst}><RotateCcw size={12} />{t('重试原问题')}</button>
        <button type="button" className="annotation-text-button" onClick={() => setEditor({ kind: 'reask', question: firstError.question })}><Pencil size={12} />{t('修改问题')}</button>
      </div>}
    </div>
    <footer className="sub-annotation-card-footer">
      {saved && !editor ? <FollowUpComposer value={followUp} onChange={setFollowUp} onSend={submit} disabled={disabled}
        onStop={pending && child ? () => actions.streams.stop(child.id) : undefined} /> : showComposer && <form className="sub-annotation-composer" data-writing-note={writingNote || undefined} onSubmit={event => { event.preventDefault(); submit(); }}>
        <textarea data-voice-input={writingNote ? undefined : true} ref={input} rows={writingNote ? 3 : 1} value={value} aria-label={t(inputLabel)}
          placeholder={t(prompt)} onChange={event => changeText(event.target.value)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={event => {
            if (writingNote || editor?.kind === 'edit' || event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey
              || event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
            event.preventDefault(); submit();
          }} />
        {editor?.kind === 'edit' && <textarea rows={3} value={editor.answer} aria-label={t('回答')}
          onChange={event => setEditor({ ...editor, answer: event.target.value })} />}
        <div className="sub-annotation-composer-actions">
          {!writingNote && <VoiceInputButton disabled={disabled || pending} onActive={setDictating} />}
          {(selection.draft || editor) && <button type="button" className="annotation-text-button"
            onClick={() => editor ? setEditor(null) : onCancelDraft()}>{t('取消')}</button>}
          <button type="submit" data-reader-send className="annotation-icon-button sub-annotation-send" {...confirmShortcut} disabled={disabled || pending || dictating || !value.trim() || editor?.kind === 'edit' && !editor.answer.trim()}
            aria-label={t(submitLabel)} title={t(submitLabel)}>
            {submitLabel === '发送' ? <Send size={15} /> : t(submitLabel)}
          </button>
        </div>
      </form>}
      {pending && !answered && child && <div className="sub-annotation-actions">
        <button type="button" className="annotation-text-button" onClick={() => actions.streams.stop(child.id)}><Square size={12} />{t('停止回答')}</button>
      </div>}
      {child && (saved || showStarScope) && !pending && !editor && <div className="sub-annotation-actions">
        {showStarScope && <AnnotationStarScope annotation={annotation} childId={child.id}/>}
        {saved && <>
        {answered && <ExchangeControls disabled={disabled} onEdit={() => setEditor({kind:'reask',question:child.question})}
          onRegenerate={()=>actions.askInAnnotation(annotation,{childId:child.id,question:child.question})}
          onDelete={()=>actions.removeExchange(annotation,child.id)}/>}
        <button type="button" className="annotation-icon-button" disabled={disabled} title={t('编辑')} aria-label={t('编辑')}
          onClick={() => setEditor(child.note === undefined ? { kind: 'edit', question: child.question, answer: child.answer } : { kind: 'note', note: child.note })}><Pencil size={13} /></button>
        {onReferenceToChat && <button type="button" className="annotation-text-button" disabled={disabled}
          onClick={() => onReferenceToChat(child.id)}><MessageSquareQuote size={13} />{t('引用到聊天')}</button>}
        {actions.toWiki && <button type="button" className="annotation-text-button" disabled={disabled} onClick={()=>actions.toWiki?.(annotation.conversationId,annotation.messageId,annotation.versionId,undefined,annotation,child.id)}>{t('整理到 Wiki')}</button>}
        {saveKnowledge && <button type="button" className="annotation-text-button"
          onClick={() => saveKnowledge(annotation, child.id)}><BookmarkPlus size={13} />{t('暂存为整理卡片')}</button>}
        </>}
      </div>}
    </footer>
  </>;
}
