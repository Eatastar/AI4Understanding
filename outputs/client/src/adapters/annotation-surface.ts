import type { TextAnnotation, TextSelector } from '@recogito/text-annotator';
import { overlappingAnnotationRanges } from './annotation-overlap';
import { reviveQuoteSelector } from './anchors';
import { pasteLeafElements } from './paste-ranges';

export interface AnnotationSurface {
  setAnnotations(annotations: TextAnnotation[], replace: boolean): void;
  setSelected(id?: string): void;
  setEmphasized?(emphasized: boolean): void;
  destroy(): void;
  state: { store: {
    recalculatePositions(): void;
    getAnnotation(id: string): TextAnnotation | undefined;
    getAt(x: number, y: number, all: true): TextAnnotation[] | undefined;
    getAnnotationBounds(id: string): { x: number; y: number; width: number; height: number } | undefined;
  } };
}

export function createAnnotationCountLayer(container: HTMLElement): HTMLDivElement {
  const layer = container.ownerDocument.createElement('div');
  layer.className = 'annotation-count-layer not-annotatable';
  layer.setAttribute('aria-hidden', 'true');
  container.append(layer);
  return layer;
}

export function paintAnnotationCounts(layer: HTMLElement, entries: Iterable<{ annotation: TextAnnotation; ranges: Range[] }>, count: (id: string) => number) {
  const doc = layer.ownerDocument;
  const fragment = doc.createDocumentFragment();
  const bounds = layer.getBoundingClientRect();
  if (bounds.width && bounds.height) for (const { annotation, ranges } of entries) {
    const size = count(annotation.id);
    if (size < 2) continue;
    const rect = ranges.at(-1)?.getClientRects();
    const last = rect && Array.from(rect).filter(item => item.width > 0 && item.height > 0).at(-1);
    if (!last) continue;
    const badge = doc.createElement('span');
    badge.className = 'annotation-highlight-count';
    badge.dataset.count = String(size);
    badge.style.left = `min(calc(${100 * (last.right - bounds.left) / bounds.width}% + 2px), calc(100% - 16px))`;
    badge.style.top = `${100 * (last.top + last.height / 3 - bounds.top) / bounds.height}%`;
    fragment.append(badge);
  }
  if (fragment.childElementCount || layer.childElementCount) layer.replaceChildren(fragment);
}

/** Parent viewport coordinates for menus/cards; source hit testing stays local. */
export function annotationViewportRect(rect: DOMRect, source?: Document): DOMRect {
  let left = rect.left, top = rect.top;
  let current = source;
  while (current && current !== document) {
    const frame = current.defaultView?.frameElement;
    if (!frame) break;
    const bounds = frame.getBoundingClientRect(); left += bounds.left + frame.clientLeft; top += bounds.top + frame.clientTop;
    current = frame.ownerDocument;
  }
  return new DOMRect(left, top, rect.width, rect.height);
}

export function annotationSourceViewport(element: HTMLElement) {
  const scrollport = element.ownerDocument.defaultView?.frameElement || element.closest('.document-reader-viewport, .chat-scroll-region');
  const bounds = scrollport && annotationViewportRect(scrollport.getBoundingClientRect(), scrollport.ownerDocument);
  return {
    left: Math.max(0, bounds?.left ?? 0), top: Math.max(0, bounds?.top ?? 0),
    right: Math.min(window.innerWidth, bounds?.right ?? window.innerWidth), bottom: Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight),
  };
}
export const elementTarget = (value: unknown): Element | null => value && typeof value === 'object' && 'nodeType' in value && value.nodeType === 1 ? value as Element : null;

export function ebookRangeSelector(range: Range, root: HTMLElement): TextSelector {
  const before = root.ownerDocument.createRange(); before.selectNodeContents(root); before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { start, end: start + range.toString().length, quote: range.toString() };
}

let nextSurface = 0;

/** Native ranges follow scroll and text reflow without rebuilding a viewport
 * overlay. Keep registry names distinct when several chat answers are mounted. */
export function createNativeAnnotationSurface(root: HTMLElement, color: (id: string) => string, count: (id: string) => number,
  slotColors?: (id: string) => readonly string[]): AnnotationSurface | undefined {
  const view = root.ownerDocument.defaultView as (Window & typeof globalThis) | null;
  if (!view?.CSS?.highlights || typeof view.Highlight !== 'function') return;
  const registry = view.CSS.highlights, prefix = 'reader-note-' + ++nextSurface + '-';
  const style = root.ownerDocument.createElement('style'); root.ownerDocument.head.append(style);
  const badges = createAnnotationCountLayer(root);
  let selected: string | undefined;
  let emphasized = false;
  // Define the three ink states only when anchors or colors change. Rewriting
  // a ::highlight stylesheet on every focus/hover restyles the whole document.
  type Ink = { states: { name: string; tint: string }[]; level: number };
  const entries = new Map<string, { annotation: TextAnnotation; ranges: Range[]; math: HTMLElement[]; inks: Ink[] }>();
  const mathPaint = new Map<HTMLElement, string[]>();
  // Document-wide ::highlight rules build inherited styles for all KaTeX
  // glyphs and unrelated paragraphs. Mark only the affected text runs.
  // Native ranges still decide which characters to paint.
  const textPaint = new Set<Element>();
  const renderedPaste = root.classList.contains('paste-rendered');
  const inkTarget = renderedPaste ? '.paste-ink'
    : root.parentElement?.classList.contains('paste-page') ? '.annotation-plain-text' : '';
  const overlapName = prefix + 'overlap';
  const clear = () => {
    for (const el of mathPaint.keys()) {
      el.style.removeProperty('--paste-mark');
      el.classList.remove('paste-marked');
    }
    mathPaint.clear();
    for (const el of textPaint) el.classList.remove('paste-ink');
    textPaint.clear();
    for (const entry of entries.values()) for (const ink of entry.inks) {
      registry.delete(ink.states[0].name);
      if (ink.level) registry.delete(ink.states[ink.level].name);
    }
    registry.delete(overlapName);
    entries.clear();
  };
  const paint = () => {
    for (const layers of mathPaint.values()) layers.length = 0;
    for (const entry of entries.values()) {
      if (!entry.ranges.length) continue;
      const level = entry.annotation.id === selected ? emphasized ? 2 : 1 : 0;
      for (const ink of entry.inks) {
        const { name, tint } = ink.states[level];
        if (ink.level !== level) {
          // Leave the neutral highlight registered to preserve overlap order.
          const base = registry.get(ink.states[0].name);
          if (ink.level) registry.delete(ink.states[ink.level].name);
          else base?.clear();
          if (level) {
            const active = new view.Highlight(...entry.ranges);
            active.priority = 2;
            registry.set(name, active);
          } else for (const range of entry.ranges) base?.add(range);
          ink.level = level;
        }
        for (const el of entry.math) {
          const layers = mathPaint.get(el) ?? [];
          const layer = `linear-gradient(${tint},${tint})`;
          if (level) layers.unshift(layer); else layers.push(layer);
          mathPaint.set(el, layers);
        }
      }
    }
    for (const [el, layers] of mathPaint) {
      el.classList.add('paste-marked');
      el.style.setProperty('--paste-mark',layers.join(','));
    }
  };
  const rects = (id: string) => (entries.get(id)?.ranges || []).flatMap(range => [...range.getClientRects()]);
  const recalculatePositions = () => paintAnnotationCounts(badges, entries.values(), count);
  return {
    setAnnotations(annotations) {
      clear();
      const rules: string[] = [];
      for (const annotation of annotations) {
        const selectors = annotation.target.selector.flatMap(selector => reviveQuoteSelector(selector, root));
        const ranges = selectors.map(selector => selector.range);
        const math: HTMLElement[] = [];
        if (renderedPaste) for (const selector of selectors) {
          for (const el of pasteLeafElements(root, selector)) {
            // A rendered equation gets one background, never one per glyph.
            if (el.getAttribute('role') === 'math') math.push(el);
            else {
              textPaint.add(el);
              // Syntax-highlighted code includes nested token spans.
              for (const token of el.children) textPaint.add(token);
            }
          }
        }
        const colors = slotColors?.(annotation.id) ?? [color(annotation.id)];
        const idleLine = count(annotation.id) > 1 ? 'underline dotted' : 'none';
        const inks = colors.map((ink, i) => {
          const states = [40, 65, 77].map((opacity, level) => {
            const name = `${prefix}${entries.size}-${i}-${level}`;
            const strength = colors.length === 1 ? opacity : Math.min(opacity, 100 * (1 - (level ? .24 : .45) ** (1 / colors.length)));
            const tint = `color-mix(in srgb, ${ink} ${strength}%, transparent)`;
            rules.push(`${inkTarget}::highlight(${name}){background-color:${tint};text-decoration:${level ? 'underline' : idleLine};}`);
            return { name, tint };
          });
          if (ranges.length) registry.set(states[0].name, new view.Highlight(...ranges));
          return { states, level: 0 };
        });
        entries.set(annotation.id, { annotation: { ...annotation, target: { ...annotation.target, selector: selectors } }, ranges, inks, math });
      }
      const overlaps = overlappingAnnotationRanges(entries);
      if (overlaps.length) {
        const highlight = new view.Highlight();
        for (const { range } of overlaps) highlight.add(range);
        highlight.priority = 1;
        registry.set(overlapName, highlight);
        rules.push(`${inkTarget}::highlight(${overlapName}){text-decoration:underline dotted currentColor;}`);
      }
      for (const el of textPaint) el.classList.add('paste-ink');
      const css = rules.join('\n');
      if (style.textContent !== css) style.textContent = css;
      paint();
      recalculatePositions();
    },
    setSelected(id) { if (selected !== id) { selected = id; paint(); } },
    setEmphasized(value) { if (emphasized !== value) { emphasized = value; paint(); } },
    destroy() { clear(); style.remove(); badges.remove(); },
    state: { store: {
      recalculatePositions,
      getAnnotation(id) { return entries.get(id)?.annotation; },
      getAt(x, y) {
        const bounds = root.getBoundingClientRect(); const px = bounds.left + x, py = bounds.top + y;
        return [...entries.values()].filter(entry => rects(entry.annotation.id).some(rect => px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom)).map(entry => entry.annotation);
      },
      getAnnotationBounds(id) {
        const ranges = rects(id); if (!ranges.length) return;
        const bounds = root.getBoundingClientRect(), area = annotationSourceViewport(root);
        const rect = ranges.find(rect => {
          const projected = annotationViewportRect(rect, root.ownerDocument);
          return projected.bottom > area.top && projected.top < area.bottom;
        }) || ranges[0];
        // A pasted sentence can be many runs (emphasis, text, TeX). Use
        // all of its visible ink to avoid placing the popup on the formula.
        if (root.classList.contains('paste-rendered')) {
          const visible = ranges.filter(r => r.width && r.height && r.bottom > area.top && r.top < area.bottom);
          if (visible.length) {
            const box = visible.reduce((b,r) => ({left:Math.min(b.left,r.left),top:Math.min(b.top,r.top),
              right:Math.max(b.right,r.right),bottom:Math.max(b.bottom,r.bottom)}), visible[0] as Pick<DOMRect,'left'|'top'|'right'|'bottom'>);
            return {x:box.left-bounds.left,y:box.top-bounds.top,width:box.right-box.left,height:box.bottom-box.top};
          }
        }
        return { x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height };
      },
    } },
  };
}
