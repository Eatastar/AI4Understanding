// Each live page owns its normal annotation and version binding. Never use a
// guessed offset or construct a second kind of anchor for gamepad selections.
export const readerSelections = new WeakMap<Element, {
  ask: (range: Range) => boolean;
  translate?: (range: Range) => void;
  openAt: (x: number, y: number) => boolean;
}>();

export interface ReaderGlyph {
  page: Element;
  range: Range;
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

// A chat answer has one anchor owner even when a range crosses Markdown
// blocks. Child notes keep their narrower, per-answer binding.
const textLayers = '[data-parent-answer-block], .ebook-text, .document-text-layer, .annotation-plain-text, .annotation-answer-ready > .paste-prose, .annotation-answer-ready > .annotation-markdown';
const skipText = 'button, input, textarea, select, summary, [role=button], .katex-mathml, .not-annotatable, [hidden]';

export function selectionOwner(element: Element | null) {
  const layer = element?.closest(textLayers);
  const owner = layer?.closest('.parent-annotation-answer, .annotation-answer-ready');
  return owner && readerSelections.has(owner) ? owner : undefined;
}

function glyph(node: Text, offset: number) {
  if (offset < 0 || offset >= node.length) return;
  const part = segmenter?.segment(node.data).containing(offset);
  const start = part?.index ?? (offset && /[\uDC00-\uDFFF]/.test(node.data[offset]) ? offset - 1 : offset);
  const length = part?.segment.length ?? (node.data.codePointAt(start)! > 65535 ? 2 : 1);
  const range = node.ownerDocument.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + length);
  return range;
}

// Coordinates are relative to the text's owner document (including EPUB frames).
export function glyphAt(surface: Element, x: number, y: number, showText = false): ReaderGlyph | undefined {
  const doc = surface.ownerDocument;
  const point = doc.caretPositionFromPoint?.(x, y);
  const caret = !point && doc.caretRangeFromPoint?.(x, y);
  const node = point?.offsetNode ?? (caret && caret.startContainer);
  const offset = point?.offset ?? (caret && caret.startOffset);
  if (!node || node.nodeType !== Node.TEXT_NODE || typeof offset !== 'number') return;
  if (node.parentElement?.closest(skipText)) return;
  const source = selectionOwner(node.parentElement);
  const page = source ?? (showText ? node.parentElement : null);
  if (!page || !surface.contains(page) || (!showText && !readerSelections.has(page))) return;
  if (!source && (page.closest('button, label, select, summary, [role=button], a') || getComputedStyle(page).userSelect === 'none')) return;
  // Hit testing yields a caret between two glyphs. Use actual ink boxes on
  // both sides, so whitespace between columns never selects a remote word.
  let best: ReaderGlyph | undefined;
  let distance = Infinity;
  for (const index of [offset, offset - 1]) {
    const range = glyph(node as Text, index);
    if (!range) continue;
    const rect = range.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const dx = Math.max(0, rect.left - x, x - rect.right);
    const dy = Math.max(0, rect.top - y, y - rect.bottom);
    if (dx <= 3 && dy <= Math.min(6, rect.height / 3) && dx + dy < distance) {
      distance = dx + dy;
      best = { page, range };
    }
  }
  return best;
}

export function adjacentGlyph(from: ReaderGlyph, direction: number): ReaderGlyph | undefined {
  const { page, range } = from;
  const layer = range.startContainer.parentElement?.closest(textLayers);
  if (!layer || !page.contains(layer)) return;
  const walker = page.ownerDocument.createTreeWalker(layer, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest(skipText) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  walker.currentNode = range.startContainer;
  let offset = direction < 0 ? range.startOffset - 1 : range.endOffset;
  for (;;) {
    const next = glyph(walker.currentNode as Text, offset);
    if (next) {
      if (next.getBoundingClientRect().width) return { page, range: next };
      offset = direction < 0 ? next.startOffset - 1 : next.endOffset;
      continue;
    }
    const node = (direction < 0 ? walker.previousNode() : walker.nextNode()) as Text | null;
    if (!node) return;
    offset = direction < 0 ? node.length - 1 : 0;
  }
}

export function betweenGlyphs(start: ReaderGlyph, end: ReaderGlyph) {
  if (start.page !== end.page || !start.page.contains(start.range.startContainer) || !end.page.contains(end.range.startContainer)) return;
  const [first, last] = start.range.compareBoundaryPoints(Range.START_TO_START, end.range) <= 0
    ? [start.range, end.range] : [end.range, start.range];
  const range = first.cloneRange();
  range.setEnd(last.endContainer, last.endOffset);
  return range;
}

// Delegate word and sentence boundaries to the same engine that handles
// mouse selection. Keep the original range for exact contraction with LB.
export function expandPassage(page: Element, original: Range, level: number) {
  if (!level) return original;
  const selection = page.ownerDocument.getSelection();
  const scope = original.startContainer.parentElement?.closest('[data-parent-answer-block]') ?? page;
  if (!selection?.modify || !scope.contains(original.endContainer)) return original;
  const unit = ['word', 'sentence', 'paragraph'][level - 1];
  const result = original.cloneRange();
  const extend = (start: boolean) => {
    const node = start ? original.startContainer : original.endContainer;
    const range = (node.nodeType === Node.TEXT_NODE && glyph(node as Text, start ? original.startOffset : original.endOffset - 1)) || original.cloneRange();
    range.collapse(!start);
    selection.removeAllRanges();
    selection.addRange(range);
    selection.modify('extend', start ? 'backward' : 'forward', unit);
    if (!selection.rangeCount) return;
    const expanded = selection.getRangeAt(0);
    if (start && scope.contains(expanded.startContainer) && result.compareBoundaryPoints(Range.START_TO_START, expanded) > 0)
      result.setStart(expanded.startContainer, expanded.startOffset);
    if (!start && scope.contains(expanded.endContainer) && result.compareBoundaryPoints(Range.END_TO_END, expanded) < 0)
      result.setEnd(expanded.endContainer, expanded.endOffset);
  };
  // Extend from the opposite edge of each boundary glyph, never a whole
  // selection's far end (which could shrink a multi-word range).
  extend(true);
  extend(false);
  return result;
}
