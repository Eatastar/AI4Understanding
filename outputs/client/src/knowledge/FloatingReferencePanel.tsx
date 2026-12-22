import { CopyMaterialsButton } from '../components/CopyMaterialsButton';
import { selectedReferenceMarkdown } from './annotation-materials';
import { AnnotationStar } from '../components/AnnotationStar';
import { exchangeListId } from './legacy-reader-adapter';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowDownToLine, ChevronDown, GripHorizontal, Layers, PanelTop, Plus, X } from 'lucide-react';
import { MathMarkdown } from '../components/MathMarkdown';
import { confirmationScope } from '../hooks/confirmation-shortcut';
import { t } from '../i18n/locale';
import { WIKI_REFERENCE_DRAG } from './wiki-editor';
import { clampReferenceFrame, loadReferencePreferences, referenceFraction, referenceFrame, referencePanelStyle, saveReferencePreferences, type ReferenceFrame } from './reference-preferences';
import type { ReferenceItem } from './wiki-types';

const viewportSize = () => ({ width: Math.max(1, window.innerWidth), height: Math.max(1, window.innerHeight) });
type PointerGesture = { id: number; kind: 'move' | 'resize'; x: number; y: number; frame: ReferenceFrame; changed?: boolean };

export function FloatingReferencePanel({ items, starred, aiSources, onAdd, onClose, onInsert, onImport, toggleAI, onRemove, hasSource, onOpen }: {
  items: readonly ReferenceItem[]; starred: ReadonlySet<string>; aiSources: ReadonlySet<string>;
  onImport: (answer: string) => void;
  onAdd: () => void; onClose: () => void; onInsert: (item: ReferenceItem) => void;
  toggleAI: (item: ReferenceItem) => void; onRemove: (item: ReferenceItem) => void;
  hasSource: (item: ReferenceItem) => boolean; onOpen: (item: ReferenceItem) => void;
}) {
  const [preferences, setPreferences] = useState(loadReferencePreferences);
  const [expandedId, setExpandedId] = useState<string>();
  const current = useRef(preferences);
  const update = (next: Partial<typeof preferences>, persist = false) => {
    current.current = { ...current.current, ...next };
    setPreferences(current.current);
    if (persist) saveReferencePreferences(current.current);
  };
  const [viewport, setViewport] = useState(viewportSize);
  const [focused, setFocused] = useState(true);
  const [peek, setPeek] = useState(false);
  const dim = preferences.mode === 'translucent' && !focused;
  const [dragFrame, setDragFrame] = useState<ReferenceFrame>();
  const root = useRef<HTMLElement>(null);
  const drag = useRef<PointerGesture | null>(null);
  const frame = dragFrame ?? referenceFrame(preferences.frame, viewport);
  const fitContent = !preferences.frame || preferences.fitContent === true;
  const style = referencePanelStyle(frame, viewport, fitContent && !(dragFrame && drag.current?.kind === 'resize'));
  const frameRef = useRef(frame);
  frameRef.current = frame;
  useEffect(() => {
    const resize = () => setViewport(viewportSize());
    const hit = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node) setFocused(Boolean(root.current?.contains(event.target)));
    };
    const move = (event: PointerEvent) => {
      const gesture = drag.current;
      if (!gesture || gesture.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
      if (!gesture.changed && Math.hypot(dx, dy) < 3) return;
      gesture.changed = true;
      const start = gesture.frame, size = viewportSize();
      const next = gesture.kind === 'move'
        ? { ...start, left: start.left + dx, top: start.top + dy }
        : { ...start, width: Math.min(start.width + dx, size.width - start.left - 8),
          height: Math.min(start.height + dy, size.height - start.top - 8) };
      const placed = clampReferenceFrame(next, size);
      frameRef.current = placed;
      setDragFrame(placed);
    };
    const finish = (event: PointerEvent) => {
      const gesture = drag.current;
      if (gesture?.id !== event.pointerId) return;
      drag.current = null;
      if (!gesture.changed) return;
      const size = viewportSize();
      const fitContent = gesture.kind === 'move' && (!current.current.frame || current.current.fitContent === true);
      update({ frame: referenceFraction(clampReferenceFrame(frameRef.current, size), size), fitContent }, true);
      setDragFrame(undefined);
    };
    window.addEventListener('resize', resize);
    document.addEventListener('pointerdown', hit, true);
    document.addEventListener('focusin', hit, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', finish, true);
    window.addEventListener('lostpointercapture', finish, true);
    return () => {
      window.removeEventListener('resize', resize);
      document.removeEventListener('pointerdown', hit, true);
      document.removeEventListener('focusin', hit, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', finish, true);
      window.removeEventListener('pointercancel', finish, true);
      window.removeEventListener('lostpointercapture', finish, true);
    };
  }, []);
  useEffect(() => {
    if (!dim) { setPeek(false); return; }
    const show = (event: KeyboardEvent) => {
      if (event.key === 'Alt' && !event.ctrlKey && !event.metaKey && !event.isComposing) {
        event.preventDefault();
        setPeek(true);
      }
    };
    const hide = (event: KeyboardEvent) => { if (event.key === 'Alt' || !event.altKey) setPeek(false); };
    const blur = () => setPeek(false);
    window.addEventListener('keydown', show, true);
    window.addEventListener('keyup', hide, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', show, true);
      window.removeEventListener('keyup', hide, true);
      window.removeEventListener('blur', blur);
    };
  }, [dim]);

  function renderItem(item: ReferenceItem) {
    const expanded = expandedId === item.id;
    const location = [item.sourceTitle, item.locator?.page && t('第 {0} 页', [item.locator.page])].filter(Boolean).join(' · ');
    return <article key={item.id} className="wiki-reference-card" draggable onDragStart={event => {
      event.dataTransfer.setData(WIKI_REFERENCE_DRAG, item.id);
      event.dataTransfer.effectAllowed = 'copy';
    }}>
      <div className="wiki-reference-row">
        <input type="checkbox" checked={aiSources.has(item.id)} onChange={() => toggleAI(item)}
          aria-label={t('用于本次 AI 编辑') + ' · ' + item.title} title={t('用于本次 AI 编辑')} />
        <button type="button" className="wiki-reference-expand" aria-expanded={expanded} title={item.title}
          onClick={() => setExpandedId(expanded ? undefined : item.id)}>
          <AnnotationStar active={starred.has(exchangeListId(item) ?? '')} /><span>{item.title}</span><ChevronDown size={14} aria-hidden="true" />
        </button>
      </div>
      {expanded && <div className="wiki-reference-detail">
        {location && <small className="wiki-muted">{location}</small>}
        {item.kind === 'annotation' || item.kind === 'ai_inquiry'
          ? <MathMarkdown referencePreview>{item.content}</MathMarkdown> : <p className="wiki-reference-plain">{item.content}</p>}
        <div className="wiki-reference-actions">
          <button type="button" className="wiki-reference-insert" disabled={!hasSource(item)} onClick={() => onOpen(item)}>
            {t(hasSource(item) ? '查看出处' : '来源暂不可用')}</button>
          <button type="button" className="wiki-reference-insert" onMouseDown={event => event.preventDefault()} onClick={() => onInsert(item)}>
            <ArrowDownToLine size={13} />{t('插入引用')}</button>
          {(item.kind === 'ai_inquiry' || item.kind === 'annotation') &&
            <button type="button" className="wiki-reference-insert" onClick={() => onImport(item.exchange?.text ?? item.content)}>
              {t('导入正文')}</button>}
          <button type="button" className="wiki-reference-insert" onClick={() => { setExpandedId(undefined); onRemove(item); }}>{t('移出参考框')}</button>
        </div>
      </div>}
    </article>;
  }
  const start = (kind: PointerGesture['kind'], event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || drag.current) return;
    if (kind === 'move' && event.target instanceof Element && event.target.closest('button')) return;
    event.preventDefault();
    setFocused(true);
    const height = root.current?.getBoundingClientRect().height ?? frame.height;
    drag.current = { kind, id: event.pointerId, x: event.clientX, y: event.clientY, frame: { ...frame, height } };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Window listeners handle gestures within the viewport. */ }
  };
  return <aside ref={root} className="wiki-reference-panel" aria-label={t('参考资料')} style={style} {...confirmationScope}
    data-mode={preferences.mode} data-dimmed={dim || undefined} data-peek={dim && peek || undefined} data-moving={dragFrame ? true : undefined}>
    <header className="wiki-reference-header" onPointerDown={event => start('move', event)}>
      <GripHorizontal size={14} aria-hidden="true" /><strong>{t('参考资料')}</strong>
      <button type="button" className="wiki-reference-add" onClick={onAdd}><Plus size={14} aria-hidden="true" />{t('添加资料')}</button>
      <button type="button" className="wiki-reference-mode" aria-label={t(preferences.mode === 'solid' ? '切换到失焦淡出' : '切换到固定显示')} aria-pressed={preferences.mode === 'solid'}
        onMouseDown={event => event.preventDefault()} onClick={() => {
          setFocused(true);
          update({ mode: preferences.mode === 'solid' ? 'translucent' : 'solid' }, true);
        }} title={t(preferences.mode === 'solid' ? '切换到失焦淡出' : '切换到固定显示')}>
        {preferences.mode === 'solid' ? <PanelTop size={13} /> : <Layers size={13} />}
        <span>{t(preferences.mode === 'solid' ? '固定显示' : '失焦淡出')}</span>
      </button>
      <button type="button" className="wiki-reference-close" aria-label={t('关闭参考框')} title={t('关闭参考框')} onClick={onClose}><X size={15}/></button>
    </header>
    <div className="wiki-reference-content">
      <div className="wiki-reference-list">
        {items.length ? items.map(renderItem) : <p className="wiki-muted">{t('还没有添加参考资料。')}</p>}
      </div>
    </div>
    {aiSources.size > 0 && <footer className="wiki-reference-copy">
      <span>{t('已选 {0} 项资料', [aiSources.size])}</span>
      <CopyMaterialsButton className="wiki-action" markdown={() => selectedReferenceMarkdown(items, aiSources)}/>
    </footer>}
    <button type="button" aria-label={t('调整参考框尺寸')} title={t('调整参考框尺寸')} className="wiki-reference-resize" tabIndex={-1}
      onPointerDown={event => start('resize', event)} />
  </aside>;
}
