export interface PdfTextBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Text runs can split at each font change or math glyph. Keep adjacent runs on
 * one line together, and leave whitespace between lines and columns unpainted. */
export function referenceLineBoxes(rects: Iterable<PdfTextBox>, canJoin?: (a: PdfTextBox, b: PdfTextBox) => boolean): PdfTextBox[] {
  const lines: PdfTextBox[] = [];
  for (const rect of rects) {
    if (rect.right <= rect.left || rect.bottom <= rect.top) continue;
    let box: PdfTextBox = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    let index = lines.length;
    for (let i = lines.length - 1; i >= 0; i--) {
      const other = lines[i];
      const height = box.bottom - box.top, otherHeight = other.bottom - other.top;
      const overlap = Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top);
      const centerDelta = Math.abs((box.top + box.bottom - other.top - other.bottom) / 2);
      const gap = Math.max(box.left - other.right, other.left - box.right);
      if (overlap < .55 * Math.min(height, otherHeight) || centerDelta > .45 * Math.max(height, otherHeight) || gap > .4 * Math.min(height, otherHeight)) continue;
      if (canJoin && !canJoin(box, other)) continue;
      box = { left: Math.min(box.left, other.left), right: Math.max(box.right, other.right), top: Math.min(box.top, other.top), bottom: Math.max(box.bottom, other.bottom) };
      lines.splice(i, 1);
      index = i;
    }
    lines.splice(index, 0, box);
  }
  return lines;
}

const transpose = (b: PdfTextBox): PdfTextBox => ({ left: b.top, top: b.left, right: b.bottom, bottom: b.right });
/** Align the thickness of overlapping strokes on the same body-text line.
 * These are transient paint boxes. Leave their inline endpoints, standalone
 * scripts, neighboring lines and column gutters where the PDF positioned them. */
export function alignPdfHighlightRows(boxes: readonly PdfTextBox[], vertical = false) {
  if (boxes.length < 2) return;
  const oriented = vertical ? boxes.map(transpose) : boxes;
  const shareLine = (a: PdfTextBox, b: PdfTextBox) => a.left < b.right && b.left < a.right
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= .72 * Math.max(a.bottom - a.top, b.bottom - b.top);
  const rows = referenceLineBoxes(oriented, shareLine);
  for (const [i, box] of oriented.entries()) {
    const row = rows.find(r => r.left <= box.left && r.right >= box.right && shareLine(r, box));
    if (!row) continue;
    if (vertical) { boxes[i].left = row.top; boxes[i].right = row.bottom; }
    else { boxes[i].top = row.top; boxes[i].bottom = row.bottom; }
  }
}

const usableBox = (b: PdfTextBox) => Number.isFinite(b.left) && Number.isFinite(b.top) && Number.isFinite(b.right)
  && Number.isFinite(b.bottom) && b.left < b.right && b.top < b.bottom;
const intersects = (a: PdfTextBox, b: PdfTextBox) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** PDF.js supplies three corners per painted image, normalized to the original page raster. */
export function pdfImageBoxes(corners: ArrayLike<number> | null | undefined): PdfTextBox[] {
  const images: PdfTextBox[] = [];
  if (!corners) return images;
  for (let i = 0; i + 5 < corners.length; i += 6) {
    const [x, y, x1, y1, x2, y2] = Array.from({ length: 6 }, (_, j) => corners[i + j]);
    // Use rectangular, axis-aligned image placements only (including quarter turns).
    if (!(x === x1 && y === y2 || x === x2 && y === y1)) continue;
    const box = { left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) };
    if (usableBox(box)) images.push(box);
  }
  return images;
}

/** Highlight one verified text range at a time. All inputs use the same viewport coordinates. */
export function pdfHighlightBoxes(rects: readonly PdfTextBox[], page: PdfTextBox, rotated = false,
  excluded: readonly PdfTextBox[] = [], images: readonly PdfTextBox[] = []): PdfTextBox[] {
  if (!usableBox(page)) return [];
  const orient = (b: PdfTextBox) => rotated ? transpose(b) : b;
  const text = rects.filter(usableBox).map(orient);
  if (!text.length) return [];
  const extent = text.reduce((a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }));
  const obstacles = excluded.map(orient).filter(b => intersects(extent, b));
  const height = (b: PdfTextBox) => b.bottom - b.top;
  const inline = images.map(orient).filter(image => {
    if (obstacles.some(b => intersects(b, image))) return false;
    // An image has no text offsets. Include it only between selected words on the
    // same line, with a real image placement filling their gap on both sides.
    let before = false, after = false;
    for (const word of text) {
      const h = height(word), mid = (image.top + image.bottom) / 2;
      if (height(image) > 1.5 * h || mid < word.top || mid > word.bottom) continue;
      const leftGap = image.left - word.right, rightGap = word.left - image.right;
      before ||= leftGap >= -.1 * h && leftGap <= .4 * h;
      after ||= rightGap >= -.1 * h && rightGap <= .4 * h;
      if (before && after) return true;
    }
    return false;
  });
  const canJoin = (a: PdfTextBox, b: PdfTextBox) => {
    const gap = { left: Math.min(a.right, b.right), right: Math.max(a.left, b.left),
      top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) };
    return gap.right <= gap.left || !obstacles.some(other => intersects(gap, other));
  };
  const width = page.right - page.left, pageHeight = page.bottom - page.top;
  // Trim each font run's leading before merging. A line-sized inset cuts
  // the descender off small subscripts; the image bounds are already tight.
  const textBands = text.map(b => ({ ...b, top: b.top + .1 * height(b), bottom: b.bottom - .1 * height(b) }));
  return referenceLineBoxes([...textBands, ...inline], canJoin).flatMap(line => {
    const b = orient(line);
    const left = Math.max(page.left, b.left), right = Math.min(page.right, b.right);
    const top = Math.max(page.top, b.top), bottom = Math.min(page.bottom, b.bottom);
    return right > left && bottom > top ? [{ left: (left - page.left) / width, right: (right - page.left) / width,
      top: (top - page.top) / pageHeight, bottom: (bottom - page.top) / pageHeight }] : [];
  });
}

/** PDF text runs are absolutely positioned. DOM order is not a hit-test. */
export function nearestPdfTextBox(boxes: readonly PdfTextBox[], x: number, y: number): number | null {
  let nearest: number | null = null;
  let best = Infinity;
  for (let index = 0; index < boxes.length; index += 1) {
    const box = boxes[index];
    if (![box.left, box.top, box.right, box.bottom].every(Number.isFinite)
      || box.right < box.left || box.bottom < box.top) continue;
    const dx = Math.max(box.left - x, 0, x - box.right);
    const dy = Math.max(box.top - y, 0, y - box.bottom);
    // Prefer the line under the pointer, including its short-line trailing gap.
    // The tiny tie-breaker handles overlapping superscripts and base text.
    const score = dx * dx + 4 * dy * dy + .001 * (y - (box.top + box.bottom) / 2) ** 2;
    if (score < best) { best = score; nearest = index; }
  }
  return nearest;
}

/** DOM ranges use UTF-16 offsets; never place a caret inside a grapheme. */
export function pdfCaretOffsets(text: string): number[] {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return [0, ...Array.from(segmenter.segment(text), part => part.index + part.segment.length)];
}
