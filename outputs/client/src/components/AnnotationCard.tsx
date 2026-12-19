import { AnnotationStar, AnnotationStarScope } from './AnnotationStar';
import { VoiceInputButton } from './VoiceInputButton';
import { t } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { BookmarkPlus, Check, CornerDownLeft, GripHorizontal, ListPlus, LoaderCircle, MessageSquareQuote, Pencil, Plus, RotateCcw, Send, Square, Trash2, X } from 'lucide-react';
import { MathMarkdown } from './MathMarkdown';
import { SourceExcerpt } from './SourceExcerpt';
import { selectionSourceStart } from '../adapters/pdf-excerpt';
import { HighlightColorPicker } from './HighlightColorPicker';
import type { Annotation, DocumentAttachment } from '../domain/types';
import { canReferenceAnnotation } from '../domain/chat-references';
import { AnnotationChatActions, AnnotationSummaries } from './AnnotationSummary';
import { KnowledgeCardActions } from './KnowledgeBase';
import { CitedAnswer, AnswerHistory, AnnotationSelectionSource } from './ReaderSources';
import { AnnotationWindowTitle } from './MovableAnnotationPopup';
import { AnnotationActions } from './AnnotationActions';
import { AnnotationAnswerBody } from './AnnotationAnswerBody';
import { useAnnotationTranslation } from './Translation';
import { ExchangeControls, PreviousBranchLinks, FollowUpComposer, FollowUpTurns, useAnnotationStream, useFollowUpDraft } from './AnnotationFollowUps';
import { followUpsForAnswer } from '../domain/answer-revisions';
import type { SubAnnotationMarker } from '../hooks/useSubAnnotationHighlights';
import { boundParentTurn, canAddSubAnnotation } from '../domain/sub-annotations';
import { useInlineMathOverflow } from '../hooks/useInlineMathOverflow';
import { useStreamingScroll } from '../hooks/useStreamingScroll';
import { confirmShortcut } from '../hooks/confirmation-shortcut';

interface AnnotationCardProps {
  annotation: Annotation;
  onClose: () => void;
  onUpdate: (patch: Partial<Annotation>) => void;
  onAsk: () => void;
  onStop: () => void;
  onReask: (action: 'start' | 'cancel' | 'edit') => void;
  onDelete: () => void;
  onReferenceToChat?: (childId?: string) => void;
  disabled?: boolean;
  sourceContent?: ReactNode;
  sourceDocument?: DocumentAttachment;
  requestControls?: ReactNode;
  requestDisabled?: boolean;
  headerActions?: ReactNode;
  slots?: readonly Annotation[];
  onSwitchSlot?: (id: string) => void;
  cardRef?: RefObject<HTMLElement | null>;
}

export function AnnotationCard({ annotation, onClose, onUpdate, onAsk, onStop, onReask, onDelete, onReferenceToChat, disabled, sourceContent, sourceDocument, requestControls, requestDisabled, headerActions, slots, onSwitchSlot, cardRef }: AnnotationCardProps) {
  useLocale();
  const titleId = useId();
  const chatActions = useContext(AnnotationChatActions);
  const saveKnowledge = useContext(KnowledgeCardActions);
  const annotationActions = useContext(AnnotationActions);
  const [editing, setEditing] = useState(false);
  const [question, setQuestion] = useState(annotation.question);
  const [answer, setAnswer] = useState(annotation.answer);
  const [note, setNote] = useState(annotation.note || '');
  const canFollowUp = canAddSubAnnotation(annotation);
  const [followUpDraft, setFollowUpDraft] = useFollowUpDraft(annotation, canFollowUp ? annotation : undefined);
  const followUpStream = useAnnotationStream(annotation.id);
  const turns = useMemo(() => followUpsForAnswer(annotation), [annotation.followUps, annotation.question, annotation.answer, annotation.note]);
  const turnIndexes = useMemo(() => new Map(annotation.followUps?.map((turn, i) => [turn.id, i + 1])), [annotation.followUps]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const translating = useAnnotationTranslation(scrollRef, annotation.id);
  useInlineMathOverflow(scrollRef, '.annotation-markdown .katex');
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const selectedSlotRef = useRef<HTMLButtonElement>(null);
  const isDraft = annotation.status === 'draft';
  const reask = annotation.reask;
  const isGenerating = annotation.status === 'generating' || reask?.status === 'generating';
  useStreamingScroll(scrollRef, isGenerating || Boolean(followUpStream), annotation.id);
  const childGenerating = annotation.subAnnotations?.some(child => child.request?.status === 'generating');
  const conversationBusy = childGenerating || !!followUpStream;
  const canRetry = annotation.status === 'error' || annotation.status === 'interrupted';
  const isNote = annotation.mode === 'note';
  const singleStar = !isDraft && !annotation.qaRemoved && annotationActions?.toggleStar &&
    <AnnotationStar active={annotation.starred} onToggle={()=>annotationActions.toggleStar?.(annotation)}/>;
  const showStarScope = !isDraft && !!annotationActions?.setStars && (!annotation.qaRemoved || !!annotation.followUps?.length || !!annotation.subAnnotations?.length);
  const canSaveKnowledge = canReferenceAnnotation(annotation) && Boolean((isNote ? annotation.note : annotation.answer)?.trim()) && saveKnowledge;
  const canChooseMode = isDraft && annotation.context === undefined && annotation.originalQuestion === undefined && annotation.originalAnswer === undefined;
  const [dictating, setDictating] = useState(false);
  const sendDisabled = disabled || requestDisabled || dictating;
  const slotCount = slots?.length ?? 0;
  const deleteLabel = slotCount > 1 ? '删除当前编号批注' : '删除批注与高亮';
  const children = annotationActions?.childWindows.get(annotation.id);
  const dispatchWindow = annotationActions?.dispatchWindow;
  const rootMarkers = useMemo(() => {
    const markers = new Map<number, SubAnnotationMarker[]>();
    const saved = annotation.subAnnotations?.filter(child => !child.parentSubId && boundParentTurn(annotation,child).version === 'current') ?? [];
    const drafts = children?.flatMap(child => child.draft ? [{ ...child.draft, id: child.id }] : []) ?? [];
    for (const child of [...saved, ...drafts]) {
      const turn = child.turnIndex ?? 0;
      const list = markers.get(turn);
      if (list) list.push(child); else markers.set(turn, [child]);
    }
    return markers;
  }, [annotation, children]);
  const openMarkers = useMemo(() => new Set(children?.map(child => child.id)), [children]);
  const plainAnswer = (selectable: boolean, text = annotation.answer, turnIndex = 0) => canAddSubAnnotation(annotation) || !!annotation.subAnnotations?.length
    ? <AnnotationAnswerBody answer={text} color={annotation.color} markers={rootMarkers.get(turnIndex)} openMarkers={openMarkers}
        emphasizedMarker={annotationActions?.hoveredChild?.id}
        onOpenMarker={id => dispatchWindow?.({ type: 'open-child', ownerId: annotation.id, parentId: annotation.id, id })}
        onStage={selectable && !disabled && annotationActions?.stageSelection ? quote =>
          annotationActions.stageSelection?.(annotation.conversationId, annotation.messageId, annotation.versionId, {quote}, annotation) : undefined}
        onSelect={selectable && !disabled && canAddSubAnnotation(annotation) && dispatchWindow ? draft => {
          dispatchWindow({ type: 'open-child', ownerId: annotation.id, parentId: annotation.id, id: crypto.randomUUID(),
            draft: turnIndex ? { ...draft, turnIndex } : draft });
        } : undefined} />
    : <MathMarkdown streaming={isGenerating}>{text}</MathMarkdown>;
  const answerBody = (selectable: boolean) => <CitedAnswer key={annotation.contextReport?.requestId} annotation={annotation}
    report={annotation.status === 'answered' ? annotation.contextReport : undefined} answer={annotation.answer}>{plainAnswer(selectable)}</CitedAnswer>;
  const history = <AnswerHistory annotation={annotation} renderFollowUps={(question, answer, kind) =>
    <FollowUpTurns annotation={annotation} turns={followUpsForAnswer(annotation, question, answer, kind)}
      renderAnswer={turn => plainAnswer(false, turn.answer, turnIndexes.get(turn.id))} />} />;
  const followUpRows = <FollowUpTurns annotation={annotation} turns={turns} stream={followUpStream} disabled={disabled}
    renderAnswer={turn => plainAnswer(true, turn.answer, turnIndexes.get(turn.id))}
    onRetry={turn => askFollowUp(turn.question, turn.id)} />;
  const pendingEdit = useRef<Partial<Annotation> | null>(null);
  pendingEdit.current = editing && (isNote ? Boolean(note.trim()) && note !== (annotation.note || '') : question !== annotation.question || answer !== annotation.answer)
    ? isNote ? { note } : { question, answer } : null;
  const flushEdit = () => { const patch = pendingEdit.current; pendingEdit.current = null; if (patch) onUpdate(patch); };
  const flushRef = useRef(flushEdit); flushRef.current = flushEdit;

  useEffect(() => {
    setEditing(false);
    setQuestion(annotation.question);
    setAnswer(annotation.answer);
    setNote(annotation.note || '');
  }, [annotation.id]);

  const askFollowUp = (text: string, retryId?: string) => {
    if (annotationActions?.askInAnnotation(annotation, { question: text, followUp: true, retryId })) {
      if (!retryId) setFollowUpDraft('');
    }
  };

  useEffect(() => {
    if (isDraft || reask?.status === 'draft') questionRef.current?.focus({ preventScroll: true });
  }, [annotation.id, isNote, isDraft, reask?.status]);

  useLayoutEffect(() => {
    const item = selectedSlotRef.current;
    const list = item?.parentElement;
    if (!item || !list) return;
    const tab = item.getBoundingClientRect(), bounds = list.getBoundingClientRect();
    if (tab.right > bounds.right) list.scrollLeft += tab.right - bounds.right;
    else if (tab.left < bounds.left) list.scrollLeft += tab.left - bounds.left;
  }, [annotation.id, slotCount]);

  const startEditing = () => {
    setQuestion(annotation.question);
    setAnswer(annotation.answer);
    setNote(annotation.note || '');
    setEditing(true);
  };

  const changeMode = (mode: 'ask' | 'note') => {
    if (!canChooseMode || mode === (annotation.mode || 'ask')) return;
    // Keep the draft's text when the user changes its purpose.
    onUpdate(mode === 'note'
      ? { mode, note: annotation.question }
      : { mode, question: annotation.note || '' });
  };

  const saveEdit = () => {
    if (isNote && !note.trim()) return;
    pendingEdit.current = null;
    onUpdate(isNote
      ? { note, edited: true, updatedAt: Date.now() }
      : { question, answer, edited: true, updatedAt: Date.now() });
    setEditing(false);
  };

  const closeCard = () => {
    flushRef.current();
    onClose();
  };
  const saveNote = () => {
    if (annotation.note?.trim()) onUpdate({ note: annotation.note, status: 'noted' });
  };
  const closeRef = useRef(closeCard);
  closeRef.current = closeCard;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || event.defaultPrevented || document.querySelector('dialog[open], .translation-result, .reader-settings, .annotation-context-menu, .annotation-choice-popup, .chat-text-selection, .annotation-windows-layer .annotation-popup')) return;
      event.preventDefault(); closeRef.current();
    };
    // The note stays open while the reader interacts with chat or source text.
    // Save pending edits on explicit close, a save barrier or source unmount.
    if (annotation.figure) document.addEventListener('keydown', key);
    const saveBeforeExit = () => flushRef.current();
    document.addEventListener('learn:save-edits', saveBeforeExit);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('learn:save-edits', saveBeforeExit); flushRef.current(); };
  }, [Boolean(annotation.figure)]);

  return <section
      ref={cardRef}
      className={`annotation-card${annotation.figure ? ' figure-annotation-card' : ''}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="annotation-card"
      data-annotation-id={annotation.id}
      onKeyDown={(event) => {
        if (annotation.figure && event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229 && !document.querySelector('.translation-result')) { event.preventDefault(); event.stopPropagation(); closeCard(); }
      }}
    >
      <header className="annotation-card-header" tabIndex={0} title={t("按住标题栏拖动；聚焦后也可用方向键移动")} aria-label={t("批注标题栏，可拖动或使用方向键移动")}>
        <div className="annotation-card-heading">
          <GripHorizontal size={14} className="annotation-drag-icon" />
          {sourceContent
            ? <span className="annotation-color-dot" style={{ background: annotation.color }} />
            : <HighlightColorPicker color={annotation.color} onChange={color => onUpdate({ color })} />}
          <AnnotationWindowTitle id={titleId} level={1} />
        </div>
        <div className="annotation-card-header-actions">
          {slots && slotCount > 1 && <div className="annotation-slot-list" role="group" aria-label={t('同位置批注')}>
            {slots.map((slot, index) => <button type="button" className="annotation-slot-button" key={slot.id}
              ref={slot.id === annotation.id ? selectedSlotRef : undefined}
              aria-label={t('{0} 号批注', [index + 1])} aria-pressed={slot.id === annotation.id} title={t('{0} 号批注', [index + 1])}
              onClick={() => { if (slot.id !== annotation.id) { flushRef.current(); onSwitchSlot?.(slot.id); } }}>{index + 1}</button>)}
          </div>}
          {slots && annotationActions && <button type="button" className="annotation-icon-button" disabled={disabled}
            title={t('新增同位置批注')} aria-label={t('新增同位置批注')}
            onClick={() => { flushRef.current(); annotationActions.addSlot(annotation); }}><Plus size={16} /></button>}
          {headerActions}
          <button type="button" className="annotation-icon-button annotation-delete-button" data-reader-delete aria-label={t(deleteLabel)}
            title={t(isGenerating || conversationBusy ? '请等回答完成后再删除' : slotCount > 1 ? '删除当前编号批注，可撤销' : '删除这条批注及其高亮，可撤销')}
            disabled={isGenerating || conversationBusy} onClick={event => { event.stopPropagation(); onDelete(); }}><Trash2 size={15} /></button>
          <button type="button" data-reader-close className="annotation-icon-button" aria-label={t('关闭批注')} title={t('关闭，批注会保留')} onClick={closeCard}><X size={17} /></button>
        </div>
      </header>

      <div className="annotation-card-scroll" ref={scrollRef} data-translating={translating || undefined}>
        {sourceContent || <AnnotationQuote key={annotation.id} annotation={annotation} source={sourceDocument} />}
        {canChooseMode && <div className="annotation-mode-switch" role="group" aria-label={t("批注类型")}>
          <button type="button" aria-pressed={!isNote} onClick={() => changeMode('ask')}>{t("问 AI")}</button>
          <button type="button" aria-pressed={isNote} onClick={() => changeMode('note')}>{t("只写批注")}</button>
        </div>}
        {!isNote && requestControls}
        {!isNote && annotation.figure && annotation.modelLabel && <p className="figure-answer-model">{t('上次回答模型：{0}', [annotation.modelLabel])}</p>}

        {isDraft && isNote ? (
          <div className="annotation-draft">
            <label htmlFor={`annotation-note-${annotation.id}`}>{t(annotation.figure ? "记录你对这张图的想法" : "记录你对这段内容的想法")}</label>
            <textarea
              ref={questionRef}
              id={`annotation-note-${annotation.id}`}
              className="annotation-textarea annotation-note-editor"
              placeholder={t("写下你的批注…")}
              rows={5}
              value={annotation.note || ''}
              onChange={(event) => onUpdate({ note: event.target.value })}
            />
            <div className="annotation-draft-footer">
              <span>{t("保存在本地，不会请求 AI")}</span>
              <button type="button" className="annotation-primary-button" {...confirmShortcut} disabled={!annotation.note?.trim()} onClick={saveNote}><Check size={14} />{t("保存批注")}</button>
            </div>
            <p className="annotation-shortcut"><CornerDownLeft size={11} />{t("Ctrl / ⌘ + Enter 保存 · 草稿自动保存")}</p>
          </div>
        ) : isDraft ? (
          <div className="annotation-draft">
            <label htmlFor={`annotation-question-${annotation.id}`}>{t(annotation.figure ? '关于这张图，你想了解什么？' : "关于这段话，你想了解什么？")}</label>
            <textarea
              ref={questionRef}
              id={`annotation-question-${annotation.id}`}
              data-voice-input
              className="annotation-textarea"
              placeholder={t("写下你的问题…")}
              rows={3}
              value={annotation.question}
              disabled={disabled}
              onChange={(event) => onUpdate({ question: event.target.value })}
            />
            <div className="annotation-draft-footer">
              <span>{t(annotation.figure ? '提问会附上截图、圈画和相关原文' : annotation.anchorGroupId ? '仅引用所属文档或原回答，不带聊天和其他批注。' : '仅引用所属原文，资料按阅读设置引用')}</span>
              <VoiceInputButton disabled={disabled} onActive={setDictating} />
              <button type="button" data-reader-send className="annotation-primary-button" {...confirmShortcut} disabled={!annotation.question.trim() || sendDisabled} onClick={onAsk}><Send size={14} />{t("提问")}</button>
            </div>
            <p className="annotation-shortcut"><CornerDownLeft size={11} />{t("Ctrl / ⌘ + Enter 发送 · 草稿自动保存")}</p>
          </div>
        ) : reask ? (
          <div className="annotation-reask">
            {!annotation.qaRemoved && <p className="annotation-footnote">{t("新回答成功后替换当前问答，原高亮继续保留。")}</p>}
            {reask.status === 'draft' ? <div className="annotation-draft">
              <label htmlFor={`annotation-reask-${annotation.id}`}>{t(annotation.figure ? '关于这张图，你想了解什么？' : "关于这段原文，你想重新问什么？")}</label>
              <textarea data-voice-input ref={questionRef} id={`annotation-reask-${annotation.id}`} className="annotation-textarea" rows={4} value={reask.question} disabled={disabled} onChange={event => onUpdate({ reask: { ...reask, question: event.target.value } })} />
              <div className="annotation-edit-actions">
                <button className="annotation-text-button" onClick={() => onReask('cancel')}>{t("取消重新提问")}</button>
                <VoiceInputButton disabled={disabled} onActive={setDictating} />
                <button data-reader-send className="annotation-primary-button" {...confirmShortcut} disabled={sendDisabled || !reask.question.trim()} onClick={onAsk}><Send size={14} />{t(annotation.qaRemoved ? "发送问题" : "发送并替换")}</button>
              </div>
              <p className="annotation-footnote">{t(annotation.figure ? '提问会附上截图、圈画和相关原文' : '仅引用所属文档或原回答，不带聊天和其他批注。')}</p>
            </div> : <div className="annotation-response">
              <p className="annotation-question-text">{reask.question}</p>
              <div className="annotation-section-label annotation-answer-label">{isGenerating ? <><LoaderCircle size={13} className="annotation-spin" />{t("正在重新回答")}</> : t("新的回答未完成")}</div>
              {reask.answer ? <MathMarkdown streaming={isGenerating}>{reask.answer}</MathMarkdown> : isGenerating ? <p className="annotation-waiting">{t("正在结合原文思考…")}</p> : null}
              {isGenerating ? <div className="annotation-response-actions"><span>{t("× 只收起，回答会继续")}</span><button className="annotation-text-button" onClick={onStop}><Square size={12} />{t("停止回答")}</button></div> : <div className="annotation-error" role="status"><p>{t(reask.error || "这次回答未完成。")}{!annotation.qaRemoved && t("旧问答仍保留。")}</p><div className="annotation-reask-actions"><button className="annotation-text-button" disabled={sendDisabled} onClick={onAsk}><RotateCcw size={13} />{t("重试原问题")}</button><button className="annotation-text-button" onClick={() => onReask('edit')}>{t("修改问题")}</button><button className="annotation-text-button" onClick={() => onReask('cancel')}>{t(annotation.qaRemoved ? "取消" : "返回原问答")}</button></div></div>}
            </div>}
            {!annotation.qaRemoved && <details className="annotation-kept-answer"><summary>{t("查看当前保留的问答")}</summary><p className="annotation-question-text">{annotation.question} {singleStar}</p>{answerBody(false)}</details>}
          </div>
        ) : editing ? (
          <div className="annotation-edit-fields">
            {isNote ? <>
              <label htmlFor={`annotation-edit-note-${annotation.id}`}>{t("批注内容")}</label>
              <textarea autoFocus id={`annotation-edit-note-${annotation.id}`} className="annotation-textarea annotation-note-editor" rows={7} value={note} onChange={(event) => setNote(event.target.value)} />
            </> : <>
              <label htmlFor={`annotation-edit-question-${annotation.id}`}>{t("问题")}</label>
              <textarea autoFocus id={`annotation-edit-question-${annotation.id}`} className="annotation-textarea" rows={2} value={question} onChange={(event) => setQuestion(event.target.value)} />
              <label htmlFor={`annotation-edit-answer-${annotation.id}`}>{t("回答")}</label>
              <textarea id={`annotation-edit-answer-${annotation.id}`} className="annotation-textarea annotation-answer-editor" rows={7} value={answer} onChange={(event) => setAnswer(event.target.value)} />
            </>}
            {isNote && !note.trim() && <p className="annotation-footnote" role="status">{t("批注内容不能为空。直接关闭会保留上次内容；要移除这条批注，请点击右上角删除。")}</p>}
            <div className="annotation-edit-actions"><button type="button" className="annotation-text-button" onClick={() => { pendingEdit.current = null; setEditing(false); }}>{t("取消")}</button><button type="button" className="annotation-primary-button" {...confirmShortcut} disabled={isNote && !note.trim()} onClick={saveEdit}><Check size={14} />{t("保存修改")}</button></div>
            <p className="annotation-footnote">{t("修改只更新这条批注，不会重新请求 AI。")}</p>
          </div>
        ) : isNote ? (
          <div className="annotation-response annotation-note-response">
            <div className="annotation-section-label">{t("我的批注")} {singleStar}{annotation.edited && <span className="annotation-edited-label">{t("已编辑")}</span>}</div>
            {annotation.note ? plainAnswer(true, annotation.note) : <p className="annotation-waiting">{t("还没有批注内容。")}</p>}
            <div className="annotation-response-actions"><span>{t("已保存在本地")}</span><button type="button" className="annotation-text-button" onClick={startEditing}><Pencil size={13} />{t("编辑")}</button></div>
            {history}{followUpRows}
          </div>
        ) : (
          <div className="annotation-response">
            <p className="annotation-question-text">{annotation.originalQuestion && canRetry ? annotation.originalQuestion : annotation.question} {singleStar}</p>
            {isGenerating && <div className="annotation-section-label annotation-answer-label"><LoaderCircle size={13} className="annotation-spin" />{t("正在回答")}</div>}
            {annotation.answer || annotation.subAnnotations?.length ? answerBody(true) : isGenerating ? <p className="annotation-waiting">{t('正在结合原文思考…')}</p> : null}
            {annotation.status==='answered' && history}
            {canRetry && <div className="annotation-error" role="status"><p>{t(annotation.error || "上次回答未完成，可以重试原问题。")}</p><button type="button" className="annotation-text-button" disabled={sendDisabled} onClick={onAsk}><RotateCcw size={13} />{t("重试原问题")}</button></div>}
            {annotation.qaRemoved && <button type="button" className="annotation-text-button" onClick={() => onReask('start')}>{t("在此选区重新提问")}</button>}
            {!annotation.qaRemoved && !isGenerating && !canRetry && <div className="annotation-response-actions"><span>{t(annotation.edited ? "已编辑" : "内容已自动保存")}</span><div className="annotation-reask-actions"><button type="button" className="annotation-text-button" disabled={conversationBusy} onClick={startEditing}><Pencil size={13} />{t("编辑")}</button>{annotationActions && <ExchangeControls disabled={sendDisabled || conversationBusy} onEdit={() => onReask('start')}
              onRegenerate={() => { onReask('start'); onAsk(); }} onDelete={() => annotationActions.removeExchange(annotation)} />}</div></div>}
            {followUpRows}
            {isGenerating && <><div className="annotation-response-actions"><span>{t("关闭窗口后仍会继续回答")}</span><button type="button" className="annotation-text-button" onClick={onStop}><Square size={12} />{t("停止回答")}</button></div><p className="annotation-footnote">{t("停止后可以用原问题和首次上下文重试。")}</p></>}
          </div>
        )}
        <PreviousBranchLinks annotation={annotation}/>
        {!!annotation.summaries?.length && <AnnotationSummaries annotation={annotation} openTurn={chatActions?.openTurn} />}
      </div>
      {annotationActions && canFollowUp && !reask && !editing && <div className="annotation-follow-up">
        <FollowUpComposer value={followUpDraft} onChange={setFollowUpDraft} onSend={() => askFollowUp(followUpDraft)} disabled={disabled}
          onStop={followUpStream ? () => annotationActions.streams.stop(annotation.id) : undefined} />
      </div>}
      {(showStarScope || canReferenceAnnotation(annotation) && (onReferenceToChat || chatActions?.collect || canSaveKnowledge || annotationActions?.toWiki)) && <footer className="annotation-chat-action">
        {showStarScope && <AnnotationStarScope annotation={annotation}/>}
        {canReferenceAnnotation(annotation) && <>
        {onReferenceToChat && <button type="button" className="annotation-text-button" disabled={disabled || isGenerating} onClick={() => { flushRef.current(); onReferenceToChat(); }}><MessageSquareQuote size={14} />{t('引用到聊天继续追问')}</button>}
        {chatActions?.collect && <button type="button" className="annotation-text-button" disabled={disabled || isGenerating} onClick={() => { flushRef.current(); chatActions.collect?.(annotation); }}><ListPlus size={14} />{t('整理到新会话')}</button>}
        {annotationActions?.toWiki && <button type="button" className="annotation-text-button" disabled={disabled || isGenerating} onClick={()=>{flushRef.current();annotationActions.toWiki?.(annotation.conversationId,annotation.messageId,annotation.versionId,undefined,annotation);}}>{t('整理到 Wiki')}</button>}
        {canSaveKnowledge && <button type="button" className="annotation-text-button" disabled={disabled || isGenerating} onClick={() => { flushRef.current(); canSaveKnowledge(annotation); }}><BookmarkPlus size={14} />{t('暂存为整理卡片')}</button>}
        </>}
      </footer>}
    </section>;
}

function AnnotationQuote({ annotation, source }: { annotation: Annotation; source?: DocumentAttachment }) {
  const { quote, color } = annotation;
  const page = source?.pages.find(p => p.messageId === annotation.messageId && p.versionId === annotation.versionId);
  const start = selectionSourceStart(annotation, page);
  return <AnnotationSelectionSource label={t('查看原文')}>
    <div className="annotation-quote-block" style={{ borderColor: color }}>
      <blockquote className="annotation-quote"><SourceExcerpt text={quote} document={source} page={page} start={start}/></blockquote>
    </div>
  </AnnotationSelectionSource>;
}
