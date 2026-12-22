import { createContext, useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { constrainPopup, popupHeightLimit, POPUP_MARGIN, resizePopup } from './popup-position';
import type { PopupPosition, PopupRect, PopupSize, PopupViewport, ResizeEdge } from './popup-position';
import { t, translate } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import { AnnotationAnswerStarted } from '../hooks/useStreamingScroll';

interface Props {
  popupRef: RefObject<HTMLDivElement | null>;
  id?: string;
  style: PopupPosition & { width: number; maxHeight: number; zIndex?: number };
  children: ReactNode;
  onUserMoveOrResize?: () => void;
  onActivate?: () => void;
  onMove?: (position: PopupPosition, stage: 'drag' | 'release' | 'keyboard', resizedTo?: PopupSize) => void;
  renderAttached?: (rect: PopupRect) => ReactNode;
  isolateKeys?: boolean;
  resetLayoutKey?: number;
  resizable?: boolean;
  answerMaxHeight?: number;
  className?: string;
}

// Only the open colour palette needs this offset. An inherited CSS variable
// on the popup would invalidate every formula on each vertical drag step.
export const AnnotationPopupTop = createContext(0);

const TOOLBARS = '.topbar, .reader-toolbar-region';

const levelUnits = [[1e8, '亿', '億'], [1e4, '万', '萬'], [1000, '千', '千'], [100, '百', '百'], [10, '十', '十']] as const;

function chineseLevel(level: number, traditional: boolean, leading = true): string {
  for (const [unit, simplifiedName, traditionalName] of levelUnits) {
    if (level < unit) continue;
    const count = Math.floor(level / unit);
    const rest = level % unit;
    const prefix = leading && unit === 10 && count === 1 ? '' : chineseLevel(count, traditional, leading);
    const name = traditional ? traditionalName : simplifiedName;
    if (!rest) return prefix + name;
    const zero = rest < unit / 10 ? '零' : '';
    return prefix + name + zero + chineseLevel(rest, traditional, false);
  }
  return '零一二三四五六七八九'[level];
}

export function AnnotationWindowTitle({ id, level }: { id: string; level: number }) {
  const locale = useLocale();
  const number = locale.startsWith('zh') ? chineseLevel(level, locale === 'zh-TW') : level;
  return <strong id={id} className="annotation-window-title">{translate('{0}级批注', locale, [number])}</strong>;
}

export function readPopupViewport(): PopupViewport {
  let top = POPUP_MARGIN;
  for (const toolbar of document.querySelectorAll(TOOLBARS)) {
    const bounds = toolbar.getBoundingClientRect();
    if (bounds.height && bounds.bottom > 0 && bounds.top < innerHeight) top = Math.max(top, bounds.bottom + 8);
  }
  return { width: innerWidth, height: innerHeight, top };
}

/** Only the title bar moves the card; its contents remain normal selectable text. */
export function MovableAnnotationPopup({ popupRef, id, style, children, onUserMoveOrResize, onActivate, onMove, renderAttached, isolateKeys, resetLayoutKey, resizable = true, answerMaxHeight, className = '' }: Props) {
  useLocale();
  const [position, setPosition] = useState<PopupPosition | null>(null);
  const [viewport, setViewport] = useState(readPopupViewport);
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [contentMinimum, setContentMinimum] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [growWithAnswer, setGrowWithAnswer] = useState(false);
  const onAnswerStart = useCallback(() => setGrowWithAnswer(true), []);
  const [resized, setResized] = useState<(PopupPosition & { width: number; height?: number }) | null>(null), [resizing, setResizing] = useState<ResizeEdge | null>(null);
  const resizeRef = useRef<{ pointerId: number; edge: ResizeEdge; startX: number; startY: number; rect: PopupRect; last?: PopupRect } | null>(null);

  const positionRef = useRef<PopupPosition | null>(null);
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number; startX: number; startY: number; announced: boolean; last?: PopupPosition } | null>(null);
  useLayoutEffect(() => {
    if (resetLayoutKey === undefined) return;
    positionRef.current = null; dragRef.current = null; resizeRef.current = null;
    setPosition(null); setResized(null); setDragging(false); setResizing(null);
  }, [resetLayoutKey]);

  const moveTo = (next: PopupPosition, stage: 'drag' | 'keyboard' = 'drag') => {
    const element = popupRef.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    const limited = constrainPopup(next, bounds, viewport);
    if (onMove) { onMove(limited, stage); return limited; }
    const previous = positionRef.current;
    if (previous?.left === limited.left && previous.top === limited.top) return limited;
    positionRef.current = limited;
    setPosition(limited);
    return limited;
  };
  useLayoutEffect(() => {
    const fitWindow = () => {
      const next = readPopupViewport();
      setViewport(previous => previous.width === next.width && previous.height === next.height && previous.top === next.top ? previous : next);
    };
    const observer = new ResizeObserver(fitWindow);
    document.querySelectorAll(TOOLBARS).forEach(toolbar => observer.observe(toolbar));
    window.addEventListener('resize', fitWindow);
    fitWindow();
    return () => { observer.disconnect(); window.removeEventListener('resize', fitWindow); };
  }, []);

  useLayoutEffect(() => {
    const element = popupRef.current;
    if (!element) return;
    // Saving a child draft replaces the keyed conversation inside the same popup.
    const card = element.querySelector<HTMLElement>(':scope > [data-annotation-id], :scope > [data-sub-annotation]');
    const body = card?.querySelector<HTMLElement>(':scope > .annotation-card-scroll, :scope > .sub-annotation-scroll');
    const measure = () => {
      setMeasuredHeight(element.offsetHeight);
      if (!card || !body?.isConnected) return;
      // Wrapped actions and a multiline follow-up must leave room for three lines of text.
      // This adjusts the limit only. Short content still takes its natural height.
      const css = getComputedStyle(body);
      const font = parseFloat(css.getPropertyValue('--annotation-body-size')) || 14;
      const text = 3 * 1.65 * font + parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
      const controls = Array.from(card.children).reduce((sum, child) =>
        child === body ? sum : sum + child.getBoundingClientRect().height, 0);
      setContentMinimum(Math.ceil(controls + text + card.offsetHeight - card.clientHeight));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (body) observer.observe(body);
    measure();
    return () => observer.disconnect();
  }, [popupRef, id]);

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
    if (!event.target.closest('.annotation-card-header') || event.target.closest('button, a, input, textarea, select, summary, .highlight-color-picker, [contenteditable="true"]')) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    dragRef.current = { pointerId: event.pointerId, offsetX: event.clientX - bounds.left, offsetY: event.clientY - bounds.top, startX: event.clientX, startY: event.clientY, announced: false };
    if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.last) onMove?.(drag.last, 'release');
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const fixedHeight = resized?.height;
  const applyResize = (rect: PopupRect, edge: ResizeEdge, commit: boolean) => {
    const next = { left: rect.left, top: rect.top };
    positionRef.current = next;
    setPosition(next);
    setResized({ ...rect, height: edge === 'e' || edge === 'w' ? resized?.height : rect.height });
    onMove?.(next, commit ? 'release' : 'drag', rect);
  };
  const finishResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = resizeRef.current;
    if (start?.pointerId !== event.pointerId) return;
    resizeRef.current = null;
    setResizing(null);
    if (start.last) onMove?.(start.last, 'release', start.last);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const resetSize = () => setResized(null);
  useLayoutEffect(() => {
    const reset = () => setResized(null);
    window.addEventListener('learn:reset-annotation-size',reset);
    return () => window.removeEventListener('learn:reset-annotation-size',reset);
  },[]);
  const width = Math.max(1, Math.min(resized?.width ?? style.width, viewport.width - 2 * POPUP_MARGIN));
  // A compact opening is not the height ceiling for a growing answer.
  const minimum = Math.min(contentMinimum, answerMaxHeight ?? Infinity);
  const maxHeight = popupHeightLimit(viewport, style.maxHeight, growWithAnswer ? answerMaxHeight ?? viewport.height : undefined, fixedHeight, minimum);
  const height = fixedHeight !== undefined ? maxHeight : Math.min(measuredHeight, maxHeight);
  const placed = constrainPopup(onMove ? style : position ?? resized ?? style, { width, height }, viewport);
  const popupStyle = { ...placed, width, maxHeight, height: fixedHeight !== undefined ? height : undefined, zIndex: style.zIndex };

  return <><div
    ref={popupRef}
    id={id}
    data-cramped={maxHeight < contentMinimum || undefined}
    className={`annotation-popup ${className}${dragging ? ' annotation-popup-dragging' : ''}${fixedHeight !== undefined ? ' annotation-popup-resized' : ''}${resizing ? ' annotation-popup-resizing resize-' + resizing : ''}`}
    style={popupStyle}
    onPointerDownCapture={onActivate}
    onPointerDown={startDrag}
    onPointerMove={(event) => {
      const drag = dragRef.current;
      if (drag?.pointerId === event.pointerId) {
        const moved = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 3;
        if (!drag.announced && !moved) return;
        if (!drag.announced && moved) { drag.announced = true; setDragging(true); onUserMoveOrResize?.(); }
        drag.last = moveTo({ left: event.clientX - drag.offsetX, top: event.clientY - drag.offsetY });
      }
    }}
    onPointerUp={finishDrag}
    onPointerCancel={finishDrag}
    onLostPointerCapture={finishDrag}
    onKeyDown={(event) => {
      if (isolateKeys && event.key !== 'Escape') event.stopPropagation();
      if (!(event.target instanceof Element) || !event.target.matches('.annotation-card-header')) return;
      const direction = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key];
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      onActivate?.();
      onUserMoveOrResize?.();
      const bounds = event.currentTarget.getBoundingClientRect();
      const step = event.shiftKey ? 30 : 10;
      moveTo({ left: bounds.left + direction[0] * step, top: bounds.top + direction[1] * step }, 'keyboard');
    }}
    onKeyUp={isolateKeys ? event => event.stopPropagation() : undefined}
  ><AnnotationPopupTop.Provider value={placed.top}>
      <AnnotationAnswerStarted.Provider value={onAnswerStart}>{children}</AnnotationAnswerStarted.Provider>
    </AnnotationPopupTop.Provider>{resizable && (['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as ResizeEdge[]).map(edge => <button key={edge} type="button" className={`annotation-resize-handle resize-${edge}`} aria-label={t('调整批注框大小：{0}', [edge])} title={t('拖动调整大小，双击恢复')} onPointerDown={event => {
    if (event.button !== 0 || !event.isPrimary) return; event.preventDefault(); event.stopPropagation();
    const r = popupRef.current!.getBoundingClientRect(); resizeRef.current = { pointerId: event.pointerId, edge, startX: event.clientX, startY: event.clientY, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };
    setResizing(edge); if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
  }} onPointerMove={event => {
    const start = resizeRef.current; if (!start || start.edge !== edge || event.pointerId !== start.pointerId) return;
    if (!start.last) {
      if (Math.hypot(event.clientX - start.startX, event.clientY - start.startY) < 3) return;
      onUserMoveOrResize?.();
    }
    start.last = resizePopup(start.rect, edge, { left: event.clientX - start.startX, top: event.clientY - start.startY }, viewport, minimum);
    applyResize(start.last, edge, false);
  }} onPointerUp={finishResize} onPointerCancel={finishResize} onLostPointerCapture={finishResize} onDoubleClick={event => { event.preventDefault(); resetSize(); }} onKeyDown={event => {
    const delta = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key];
    if (event.key === 'Home' || event.key === 'Enter') { event.preventDefault(); resetSize(); return; }
    if (!delta) return; event.preventDefault(); event.stopPropagation(); const r = popupRef.current!.getBoundingClientRect(), step = event.shiftKey ? 30 : 10;
    onUserMoveOrResize?.();
    const next = resizePopup({ left: r.left, top: r.top, width: r.width, height: r.height }, edge, { left: delta[0] * step, top: delta[1] * step }, viewport, minimum);
    applyResize(next, edge, true);
  }} />)}</div>{renderAttached?.({ ...placed, width, height })}</>;
}
