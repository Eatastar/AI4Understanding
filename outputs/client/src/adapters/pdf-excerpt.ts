import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { FigureRect } from '../domain/figure';
import type { Annotation, DocumentPage } from '../domain/types';
import type { CitationRange } from '../domain/answer-citations';
import type { PdfTextBox } from '../domain/pdf-selection';
import { measurePdfRanges, setPdfHighlightImages } from './pdf-selection';
import { reviveQuoteSelector } from './anchors';
import { hasSelectionBar, selectionLayout } from './pdf-selection-layout';
import { loadPdfJs } from './documents';
import { sourceFormulas } from './source-math';
import { createPdfTextLayer, pdfTextBounds } from './pdf-frame';
import { getFigureBase, type FigureImage } from './figure';
import { acquirePdfPage } from './pdf-resources';

type Content = Awaited<ReturnType<PDFPageProxy['getTextContent']>>;
type Item = Extract<Content['items'][number], { str: string }>;
type Viewport = ReturnType<PDFPageProxy['getViewport']>;
export interface OpenReaderPdf { documentId: string; pdf: PDFDocumentProxy; pageStage(pageNumber: number): HTMLElement | null }
const compact = (text: string) => text.replace(/[\s\0]/gu, '');
export function selectionSourceStart(annotation: Annotation, page: DocumentPage | undefined) {
  const anchor = annotation.anchor as { sourceStart?: number; selectors?: { start: number }[] } | null;
  const first = anchor?.selectors?.[0];
  return anchor?.sourceStart ?? (first && page?.text.startsWith(annotation.quote, first.start) ? first.start : undefined);
}

function rawOffset(text: string, count: number) {
  let at = 0;
  while (count > 0 && at < text.length) if (compact(text[at++])) count--;
  return at;
}

// PDF selection text can omit the line breaks in the saved page. Keep the
// character offsets in the original page and require a unique unanchored match.
function quoteRange(pageText: string, quote: string, start?: number): CitationRange | undefined {
  const needle = compact(quote);
  if (!needle) return;
  const anchored = start !== undefined && Number.isSafeInteger(start) && start >= 0 && start < pageText.length;
  if (anchored && pageText.startsWith(quote, start)) return [start, start + quote.length];
  const source = compact(pageText);
  let offset = anchored ? compact(pageText.slice(0, start)).length : -1;
  if (offset < 0 || !source.startsWith(needle, offset)) {
    offset = source.indexOf(needle);
    if (offset < 0 || source.indexOf(needle, offset + 1) >= 0) return;
  }
  let left = rawOffset(pageText, offset);
  while (left < pageText.length && !compact(pageText[left])) left++;
  return [left, left + rawOffset(pageText.slice(left), needle.length)];
}


/** A partial first or last text run can share a line with unselected words. */
function sliceRun(item: Item, from: number, to: number, measure: (text: string, font: string) => number, style: Content['styles'][string]): Item | undefined {
  if (from === 0 && to === compact(item.str).length) return item;
  let start = rawOffset(item.str, from);
  while (start < item.str.length && !compact(item.str[start])) start++;
  const end = rawOffset(item.str, to);
  const font = style?.fontFamily ?? 'sans-serif';
  const width = measure(item.str, font);
  if (!(width > 0)) return;
  const before = Math.min(1, measure(item.str.slice(0, start), font) / width);
  const after = Math.min(1, measure(item.str.slice(0, end), font) / width);
  const [a, b, c, d, e, f] = item.transform, length = Math.hypot(a, b);
  if (!length || !(after > before)) return;
  const vertical = style?.vertical;
  const dimension = vertical ? 'height' : 'width';
  const advance = item[dimension] * (item.dir === 'rtl' ? 1 - after : before) / length;
  return { ...item, str: item.str.slice(start, end), [dimension]: item[dimension] * (after - before),
    transform: [a, b, c, d, e + advance * (vertical ? b : a), f + advance * (vertical ? -a : b)] };
}

/** Join only by layout whitespace. Different glyphs or an ambiguous old anchor
 * cannot identify a PDF excerpt, even if a similar passage exists elsewhere. */
export function pdfExcerptGeometry(content: Content, viewport: Viewport, pageText: string, quote: string, start: number | undefined,
  measure: (text: string, font: string) => number, protectSurrounding = false) {
  const items = content.items.filter((item): item is Item => 'str' in item);
  const source = compact(pageText), needle = compact(quote);
  if (!needle || items.map(item => compact(item.str)).join('') !== source) return;
  const selected = quoteRange(pageText, quote, start);
  if (!selected) return;
  const offset = compact(pageText.slice(0, selected[0])).length;
  const runs: Item[] = [], outside: Item[] = [];
  let at = 0;
  for (const item of items) {
    const next = at + compact(item.str).length;
    const intersect = (from: number, to: number, target: Item[]) => {
      if (Math.max(from, at) >= Math.min(to, next)) return;
      const piece = sliceRun(item, Math.max(0, from - at), Math.min(to, next) - at, measure, content.styles[item.fontName]);
      target.push(piece ?? item);
    };
    intersect(offset, offset + needle.length, runs);
    if (protectSurrounding) { intersect(0,offset,outside); intersect(offset+needle.length,source.length,outside); }
    at = next;
    if (!protectSurrounding && at >= offset + needle.length) break;
  }
  const bounds = pdfTextBounds({ ...content, items: runs }, viewport);
  if (!bounds.length) return;
  // Leave room for PDF drawing operators such as an overbar or matrix brackets.
  const pad = Math.max(3, Math.min(7, bounds[0].height * .45));
  let left = viewport.width, top = viewport.height, right = 0, bottom = 0;
  for (const box of bounds) {
    left = Math.min(left, box.left); top = Math.min(top, box.top);
    right = Math.max(right, box.left + box.width); bottom = Math.max(bottom, box.top + box.height);
  }
  if (protectSurrounding && pdfTextBounds({...content,items:outside},viewport).some(b =>
    b.left+b.width/2 > left && b.left+b.width/2 < right && b.top+b.height/2 > top && b.top+b.height/2 < bottom)) return;
  left = Math.max(0, left - pad); top = Math.max(0, top - pad);
  const width = Math.min(viewport.width, right + pad) - left;
  const height = Math.min(viewport.height, bottom + pad) - top;
  if (!(width > 0 && height > 0)) return;
  const rect: FigureRect = { x: left / viewport.width, y: top / viewport.height, width: width / viewport.width, height: height / viewport.height };
  return { rect, width, runs, offset };
}

function selectQuoteBoxes(stage: HTMLElement, pageText: string, excerpt: string, offset: number, marks: readonly CitationRange[]) {
  const layer = stage.querySelector<HTMLElement>('.document-text-layer');
  const raw = layer?.textContent ?? '';
  if (!layer || compact(raw) !== compact(pageText)) return [];
  const ranges: Range[] = [];
  for (const [from, to] of marks) {
    if (from < 0 || to <= from || to > excerpt.length) return [];
    const first = offset + compact(excerpt.slice(0, from)).length;
    let start = rawOffset(raw, first);
    while (start < raw.length && !compact(raw[start])) start++;
    const end = rawOffset(raw, first + compact(excerpt.slice(from, to)).length);
    if (end <= start) return [];
    const [selector] = reviveQuoteSelector({ start, end, quote: raw.slice(start, end) }, layer);
    if (!selector) return [];
    ranges.push(selector.range);
  }
  return measurePdfRanges(stage, ranges);
}

async function selectionBoxes(reader: OpenReaderPdf, page: DocumentPage, content: Content, viewport: Viewport, images: ArrayLike<number> | null,
  excerpt: string, offset: number, marks: readonly CitationRange[], signal: AbortSignal) {
  const live = reader.pageStage(page.pageNumber);
  if (live) {
    const boxes = selectQuoteBoxes(live, page.text, excerpt, offset, marks);
    if (boxes.length) return boxes;
  }
  // Virtualized pages have no mounted selection surface. Lay out the same PDF.js
  // text layer without scrolling the reader or changing its active selection.
  const library = await loadPdfJs();
  signal.throwIfAborted();
  const stage = document.createElement('div');
  stage.className = 'document-page-stage';
  stage.inert = true;
  Object.assign(stage.style, { position: 'fixed', left: '0', top: '0', visibility: 'hidden',
    width: viewport.width + 'px', height: viewport.height + 'px', minHeight: '0' });
  stage.style.setProperty('--total-scale-factor', String(viewport.scale * viewport.userUnit));
  const { element, layer } = createPdfTextLayer(document, library, content, viewport);
  stage.append(element);
  document.body.append(stage);
  const cancel = () => layer.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await layer.render();
    setPdfHighlightImages(element, images);
    signal.throwIfAborted();
    return selectQuoteBoxes(stage, page.text, excerpt, offset, marks);
  } finally {
    signal.removeEventListener('abort', cancel);
    stage.remove();
  }
}

export function projectPdfSelection(boxes: readonly PdfTextBox[], crop: FigureRect, viewport: Pick<Viewport, 'width' | 'height'>,
  image: Pick<FigureImage, 'width' | 'height' | 'pdfScale'>): FigureRect[] {
  if (!image.pdfScale) return [];
  const sx = viewport.width * image.pdfScale / image.width;
  const sy = viewport.height * image.pdfScale / image.height;
  return boxes.flatMap(box => {
    const x = Math.max(0, (box.left - crop.x) * sx), y = Math.max(0, (box.top - crop.y) * sy);
    const right = Math.min(1, (box.right - crop.x) * sx), bottom = Math.min(1, (box.bottom - crop.y) * sy);
    return right > x && bottom > y ? [{ x, y, width: right - x, height: bottom - y }] : [];
  });
}

export async function readPdfExcerpt(reader: OpenReaderPdf, page: DocumentPage, text: string, start: number | undefined, marks: readonly CitationRange[] | undefined, signal: AbortSignal, purpose: 'preview' | 'question' = 'preview') {
  if (purpose === 'question') {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > 2400 || sourceFormulas(trimmed).some(f => f.start===0 && f.end===trimmed.length)) return;
  }
  const lease = await acquirePdfPage(reader.pdf, page.pageNumber, signal);
  try {
    const content = await lease.page.getTextContent();
    signal.throwIfAborted();
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return;
    const viewport = lease.page.getViewport({ scale: 1 });
    const geometry = pdfExcerptGeometry(content, viewport, page.text, text, start, (str, font) => {
      context.font = '100px ' + font;
      return context.measureText(str).width;
    },purpose==='question');
    if (!geometry) return;
    if (purpose === 'question') {
      const { rect, runs }=geometry;
      if (rect.width*rect.height > .32 || runs.length > 180) return;
      const layout=selectionLayout(runs);
      if (!layout.stacked && !/[\p{Co}\uFFFD]/u.test(text)) {
        if (!layout.boxes.some(b=>b.short)) return;
        const [{ OPS }, operators] = await Promise.all([loadPdfJs(), lease.page.getOperatorList()]);
        signal.throwIfAborted();
        if (!hasSelectionBar(layout,operators,OPS)) return;
      }
    }
    const image = await getFigureBase(reader.pdf, { documentId: reader.documentId, pageNumber: page.pageNumber, rect: geometry.rect, strokes: [] }, signal);
    const boxes = purpose === 'preview' && marks?.length
      ? await selectionBoxes(reader, page, content, viewport, lease.page.imageCoordinates, text, geometry.offset, marks, signal) : [];
    return { image, width: geometry.width, marks: projectPdfSelection(boxes, geometry.rect, viewport, image) };
  } finally { lease.release(); }
}
