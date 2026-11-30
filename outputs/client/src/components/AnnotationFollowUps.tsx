import { useCallback, useContext, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { LoaderCircle, RotateCcw, Send, Square } from 'lucide-react';
import type { Annotation, SubAnnotationFollowUp } from '../domain/types';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { t } from '../i18n/locale';
import { AnnotationActions } from './AnnotationActions';
import { MathMarkdown } from './MathMarkdown';
import { CitedAnswer } from './ReaderSources';

export function useAnnotationStream(id?: string) {
  const streams = useContext(AnnotationActions)?.streams;
  const subscribe = useCallback((listener: () => void) => streams?.subscribe(id, listener) ?? (() => {}), [streams, id]);
  return useSyncExternalStore(subscribe, () => streams?.get(id));
}

export function StreamingAnswer({ answer }: { answer: string }) {
  return answer ? <MathMarkdown streaming>{answer}</MathMarkdown>
    : <div className="sub-annotation-waiting" role="status"><LoaderCircle size={13} className="annotation-spin" />{t('正在回答')}</div>;
}

export function FollowUpTurns({ annotation, turns, stream, renderAnswer, onRetry, disabled }: {
  annotation: Annotation;
  turns?: readonly SubAnnotationFollowUp[];
  stream?: ReturnType<typeof useAnnotationStream>;
  renderAnswer?: (turn: SubAnnotationFollowUp, index: number) => ReactNode;
  onRetry?: (turn: SubAnnotationFollowUp) => void;
  disabled?: boolean;
}) {
  return turns?.map((turn, index) => <div className="sub-annotation-turn" key={turn.id} data-follow-up-id={turn.id}>
    <p className="sub-annotation-question">{turn.question}</p>
    {turn.answer ? <CitedAnswer annotation={annotation} report={turn.contextReport} answer={turn.answer}>
      {renderAnswer ? renderAnswer(turn, index) : <MathMarkdown>{turn.answer}</MathMarkdown>}
    </CitedAnswer> : stream?.target.followUpId === turn.id ? <StreamingAnswer answer={stream.answer} /> : <div className="sub-annotation-retry">
      <span>{t(turn.incomplete?.error || '这次回答未完成。')}</span>
      {turn.incomplete?.partial && <MathMarkdown>{turn.incomplete.partial}</MathMarkdown>}
      {onRetry && <button type="button" className="annotation-text-button" disabled={disabled || !!stream}
        onClick={() => onRetry(turn)}><RotateCcw size={12} />{t('重试原问题')}</button>}
    </div>}
  </div>);
}

export function FollowUpComposer({ value, onChange, onSend, onStop, disabled }: {
  value: string; onChange: (text: string) => void; onSend: () => void; onStop?: () => void; disabled?: boolean;
}) {
  const composing = useRef(false);
  const canSend = !disabled && !onStop && !!value.trim();
  const submit = () => { if (canSend && !composing.current) onSend(); };
  return <form className="sub-annotation-composer" onSubmit={event => { event.preventDefault(); submit(); }}>
    <textarea rows={1} value={value} aria-label={t('继续追问…')} placeholder={t('继续追问，或直接说哪里需要纠正…')}
      onChange={event => onChange(event.target.value)} onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }} onKeyDown={event => {
        if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey
          || event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
        event.preventDefault(); if (!event.repeat) submit();
      }} />
    {onStop ? <button type="button" className="annotation-icon-button" aria-label={t('停止回答')} title={t('停止回答')} onClick={onStop}><Square size={13} /></button>
      : <button type="submit" className="annotation-icon-button sub-annotation-send" {...confirmShortcut} disabled={!canSend}
        aria-label={t('发送')} title={t('发送')}><Send size={15} /></button>}
  </form>;
}
