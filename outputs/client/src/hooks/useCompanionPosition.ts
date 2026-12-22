import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { readPopupViewport } from '../components/MovableAnnotationPopup';
import { SUB_ANNOTATION_ANCHORS_CHANGED, subAnnotationSourceRects } from './useSubAnnotationHighlights';
import {
  COMPANION_GAP, POPUP_MARGIN, companionArrowTop, companionAttachment, defaultPopupBounds, findCompanionOpening, placeCompanion, snapCompanion,
  type CompanionAttachment, type PopupPosition, type PopupRect, type PopupSize,
} from '../components/popup-position';

export function subAnnotationMarker(card: HTMLElement | null, id: string) {
  return card?.querySelector<HTMLButtonElement>(`[data-sub-annotation-marker="${CSS.escape(id)}"]`);
}

interface MarkerGeometry {
  center: number;
  visibleTop: number;
  visibleBottom: number;
}

export function useCompanionPosition(parent: PopupRect, parentCard: RefObject<HTMLElement | null>, popup: RefObject<HTMLDivElement | null>, id: string, reading = false) {
  const [attachment, setAttachment] = useState<CompanionAttachment>();
  const automatic = useRef(true);
  const initialOffset = useRef(24);
  const [dragPosition, setDragPosition] = useState<PopupPosition>();
  const [viewport, setViewport] = useState(readPopupViewport);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [marker, setMarker] = useState<MarkerGeometry>();
  const { width, maxHeight } = defaultPopupBounds(viewport.width, viewport.height, undefined, reading);
  const size = { width: measuredWidth || width, height: Math.min(measuredHeight || 112, Math.max(1, viewport.height - 2 * POPUP_MARGIN)) };

  useLayoutEffect(() => {
    const card = parentCard.current, element = popup.current;
    if (!card || !element) return;
    const body = card.querySelector<HTMLElement>('.annotation-card-scroll, .sub-annotation-scroll');
    let frame = 0;
    const readMarker = () => {
      const base = card.getBoundingClientRect();
      const control = subAnnotationMarker(card, id);
      if (!control) return undefined;
      const view = body?.getBoundingClientRect() ?? base;
      const rects = subAnnotationSourceRects(control, id) ?? [control.getBoundingClientRect()];
      const markerBounds = rects.find(rect => rect.height > 0 && rect.width > 0 && rect.bottom > view.top && rect.top < view.bottom
        && rect.right > view.left && rect.left < view.right);
      if (!markerBounds) return undefined;
      return {
        center: (markerBounds.top + markerBounds.bottom) / 2 - base.top,
        visibleTop: view.top - base.top,
        visibleBottom: view.bottom - base.top,
      };
    };
    const measure = () => {
      frame = 0;
      const nextViewport = readPopupViewport();
      setViewport(previous => previous.width === nextViewport.width && previous.height === nextViewport.height && previous.top === nextViewport.top ? previous : nextViewport);
      setMeasuredWidth(element.offsetWidth);
      setMeasuredHeight(element.offsetHeight);
      const next = readMarker();
      setMarker(previous => previous?.center === next?.center && previous?.visibleTop === next?.visibleTop && previous?.visibleBottom === next?.visibleBottom ? previous : next);
    };
    initialOffset.current = (readMarker()?.center ?? 48) - 23;
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule);
    resize.observe(card);
    resize.observe(element);
    if (body) resize.observe(body);
    const mutations = new MutationObserver(schedule);
    if (body) mutations.observe(body, { childList: true, subtree: true });
    body?.addEventListener('scroll', schedule, { passive: true });
    body?.addEventListener(SUB_ANNOTATION_ANCHORS_CHANGED, schedule);
    window.addEventListener('resize', schedule);
    measure();
    return () => {
      cancelAnimationFrame(frame); resize.disconnect(); mutations.disconnect();
      body?.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule);
      body?.removeEventListener(SUB_ANNOTATION_ANCHORS_CHANGED, schedule);
    };
    // Moving a card changes the geometry prop, while these observers only
    // measure its size and the marker's position inside that card.
  }, [parentCard, popup, id]);

  // The document anchor may resolve after both windows mount. Recheck the
  // available space on geometry changes, never on scroll or after a manual move.
  useLayoutEffect(() => {
    const card = parentCard.current, element = popup.current;
    if (!automatic.current || !card || !element) return;
    const start = { ...parent, height: card.offsetHeight };
    const child = { width: element.offsetWidth, height: element.offsetHeight };
    if (attachment) {
      const placed = placeCompanion(start, child, attachment, viewport);
      if (placed.left + child.width <= start.left || start.left + start.width <= placed.left ||
          placed.top + child.height <= start.top || start.top + start.height <= placed.top) return;
    }
    const others = Array.from(element.closest('.annotation-windows-layer')?.querySelectorAll<HTMLElement>('.annotation-popup') ?? [])
      .filter(other => other !== element && !other.contains(card)).map(other => other.getBoundingClientRect());
    const preferred = { left: start.left + start.width + COMPANION_GAP, top: start.top + initialOffset.current };
    setAttachment(findCompanionOpening(start, child, preferred, viewport, [start, ...others]));
  }, [parentCard, popup, id, parent.left, parent.top, parent.width, parent.height, measuredWidth, measuredHeight, viewport]);

  const side = dragPosition ? 'free' : attachment?.side ?? 'right';
  const position = dragPosition ?? placeCompanion(parent, size, attachment ?? { side: 'right', offset: 24 }, viewport);
  const arrowTop = companionArrowTop(parent, { ...position, ...size }, side, marker);
  const move = (next: PopupPosition, stage: 'drag' | 'release' | 'keyboard', resizedTo?: PopupSize) => {
    automatic.current = false;
    if (stage === 'drag') { setDragPosition(next); return; }
    // Store manual coordinates relative to the direct parent too. The entire
    // branch can therefore move together even after a card was repositioned.
    setAttachment(stage === 'release'
      ? snapCompanion(parent, { ...next, ...(resizedTo ?? size) }, viewport)
      : companionAttachment(parent, next, 'free'));
    setDragPosition(undefined);
  };
  return { position: { ...position, width, maxHeight }, side, arrowTop, move };
}
