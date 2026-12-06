import type { TextAnnotation } from '@recogito/text-annotator';
import { alignPdfHighlightRows, type PdfTextBox } from '../domain/pdf-selection';
import { createPdfMarkerPalette } from './pdf-marker-ink';
import { measurePdfRanges } from './pdf-selection';
import { reviveQuoteSelector } from './anchors';
import { createAnnotationCountLayer, paintAnnotationCounts, type AnnotationSurface } from './annotation-surface';

interface PdfAnnotationEntry {
  annotation: TextAnnotation;
  ranges: Range[];
  boxes: PdfTextBox[];
  colors: readonly string[];
}

/** All paint uses the original source ranges. Hit testing stays with each individual annotation. */
export function createPdfAnnotationSurface(root: HTMLElement, stage: HTMLElement, colors: (id: string) => readonly string[]): AnnotationSurface {
  const doc = root.ownerDocument;
  const view = doc.defaultView!;
  const layer = doc.createElement('div');
  layer.className = 'pdf-highlight-layer pdf-annotation-paint not-annotatable';
  layer.setAttribute('aria-hidden', 'true');
  const notes = doc.createElement('div'), focus = doc.createElement('div'), selectionPaint = doc.createElement('div');
  selectionPaint.className = 'pdf-selection-highlight';
  const palette = createPdfMarkerPalette(doc);
  layer.append(notes, focus, selectionPaint, palette.svg);
  stage.append(layer);
  const badges = createAnnotationCountLayer(stage);
  const entries = new Map<string, PdfAnnotationEntry>();
  let hovered: string | undefined;
  let selected: string | undefined;
  let selectionFrame = 0;

  const mark = (box: PdfTextBox, focused = false) => {
    const rect = doc.createElement('span');
    rect.className = 'pdf-highlight-box';
    if (focused) rect.dataset.selected = 'true';
    Object.assign(rect.style, {
      left: box.left * 100 + '%', top: box.top * 100 + '%',
      width: (box.right - box.left) * 100 + '%', height: (box.bottom - box.top) * 100 + '%',
    });
    return rect;
  };
  const paintNotes = () => {
    const used = new Set<string>();
    const fragment = doc.createDocumentFragment();
    for (const entry of entries.values()) {
      if (!entry.boxes.length) continue;
      for (const color of entry.colors) {
        // Composite each annotation once, including all of its measured lines.
        const stroke = doc.createElement('div');
        stroke.className = 'pdf-annotation-stroke';
        used.add(color);
        palette.apply(stroke, color);
        for (const box of entry.boxes) stroke.append(mark(box));
        fragment.append(stroke);
      }
    }
    palette.retain(used);
    notes.replaceChildren(fragment);
  };
  const paintFocus = () => {
    const id = selected ?? hovered;
    const boxes = id ? entries.get(id)?.boxes : undefined;
    if (boxes?.length || focus.childElementCount) focus.replaceChildren(...(boxes ?? []).map(box => mark(box, true)));
  };
  const notesAtPoint = (x: number, y: number) => {
    const bounds = stage.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return [];
    const px = (x - bounds.left) / bounds.width, py = (y - bounds.top) / bounds.height;
    return [...entries.values()].filter(entry => entry.boxes.some(box =>
      px >= box.left && px <= box.right && py >= box.top && py <= box.bottom)).map(entry => entry.annotation);
  };
  const setHover = (id?: string) => {
    if (hovered === id) return;
    hovered = id;
    if (!selected) paintFocus();
  };
  const hover = (event: PointerEvent) => {
    if (!entries.size || selected || event.buttons || event.pointerType === 'touch') { setHover(); return; }
    const hits = notesAtPoint(event.clientX, event.clientY);
    setHover(hits.length === 1 ? hits[0].id : undefined);
  };
  const clearHover = () => setHover();
  stage.addEventListener('pointermove', hover);
  stage.addEventListener('pointerleave', clearHover);
  stage.addEventListener('pointerdown', clearHover);
  const selectedRange = () => {
    const selection = doc.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return stage.contains(range.startContainer) && stage.contains(range.endContainer) ? range : null;
  };
  const paintSelection = () => {
    const range = selectedRange();
    const boxes = range ? measurePdfRanges(stage, [range]) : [];
    if (boxes.length || selectionPaint.childElementCount) selectionPaint.replaceChildren(...boxes.map(box => mark(box)));
    stage.toggleAttribute('data-pdf-selection-painted', boxes.length > 0);
  };
  const queueSelection = () => {
    if (selectionFrame || !selectionPaint.childElementCount && !selectedRange()) return;
    selectionFrame = view.requestAnimationFrame(() => { selectionFrame = 0; paintSelection(); });
  };
  doc.addEventListener('selectionchange', queueSelection);

  const recalculatePositions = () => {
    const bounds = stage.getBoundingClientRect();
    const rows = entries.size > 1 ? { horizontal: [] as PdfTextBox[], vertical: [] as PdfTextBox[] } : undefined;
    for (const entry of entries.values()) entry.boxes = measurePdfRanges(stage, entry.ranges, bounds, rows);
    if (rows) { alignPdfHighlightRows(rows.horizontal); alignPdfHighlightRows(rows.vertical, true); }
    paintNotes();
    paintFocus();
    paintAnnotationCounts(badges, entries.values(), id => entries.get(id)?.colors.length ?? 0);
    paintSelection();
  };
  return {
    setAnnotations(annotations) {
      entries.clear();
      for (const annotation of annotations) {
        const selectors = annotation.target.selector.flatMap(selector => reviveQuoteSelector(selector, root));
        entries.set(annotation.id, { annotation: { ...annotation, target: { ...annotation.target, selector: selectors } },
          ranges: selectors.map(selector => selector.range), boxes: [], colors: colors(annotation.id) });
      }
      recalculatePositions();
    },
    setSelected(id) { if (selected !== id) { selected = id; paintFocus(); } },
    setEmphasized(emphasized) { layer.toggleAttribute('data-companion-hovered', emphasized); },
    destroy() {
      stage.removeEventListener('pointermove', hover);
      stage.removeEventListener('pointerleave', clearHover);
      stage.removeEventListener('pointerdown', clearHover);
      doc.removeEventListener('selectionchange', queueSelection);
      view.cancelAnimationFrame(selectionFrame);
      stage.removeAttribute('data-pdf-selection-painted');
      layer.remove();
      badges.remove();
      entries.clear();
    },
    state: { store: {
      recalculatePositions,
      getAnnotation(id) { return entries.get(id)?.annotation; },
      getAt(x, y) {
        const origin = root.getBoundingClientRect();
        return notesAtPoint(origin.left + x, origin.top + y);
      },
      getAnnotationBounds(id) {
        const boxes = entries.get(id)?.boxes;
        if (!boxes?.length) return;
        const bounds = stage.getBoundingClientRect(), origin = root.getBoundingClientRect();
        const clip = root.closest('.document-reader-viewport')?.getBoundingClientRect();
        const box = boxes.find(box => !clip || bounds.top + box.bottom * bounds.height > clip.top
          && bounds.top + box.top * bounds.height < clip.bottom) || boxes[0];
        return { x: bounds.left - origin.left + box.left * bounds.width, y: bounds.top - origin.top + box.top * bounds.height,
          width: (box.right - box.left) * bounds.width, height: (box.bottom - box.top) * bounds.height };
      },
    } },
  };
}
