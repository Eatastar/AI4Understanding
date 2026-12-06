import assert from 'node:assert/strict';
import test from 'node:test';
import { alignPdfHighlightRows, nearestPdfTextBox, pdfCaretOffsets, pdfHighlightBoxes, pdfImageBoxes } from '../src/domain/pdf-selection';

test('duplicate native range boxes and tight PDF line spacing do not form darker bands', () => {
  const bounds = { left: 0, top: 0, right: 100, bottom: 100 };
  const first = { left: 8, top: 10, right: 94, bottom: 48 };
  const last = { left: 8, top: 41, right: 66, bottom: 79 };
  const boxes = pdfHighlightBoxes([first, first, last], bounds);
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].left, .08);
  assert.equal(boxes[1].right, .66);
  assert(boxes[0].bottom < boxes[1].top);
});

test('highlight geometry stays page-relative under scroll and zoom, with clipping on rotated pages', () => {
  const page = { left: 0, top: 0, right: 100, bottom: 200 };
  const box = { left: 8, top: -3, right: 32, bottom: 74 };
  const scaled = ({ left, top, right, bottom }: typeof box) => ({
    left: left * 2 + 50, right: right * 2 + 50, top: top * 2 - 100, bottom: bottom * 2 - 100,
  });
  const [normal] = pdfHighlightBoxes([box], page, true);
  const [after] = pdfHighlightBoxes([scaled(box)], scaled(page), true);
  assert.equal(normal.top, 0);
  assert(normal.left > .08 && normal.right < .32);
  for (const side of ['left', 'top', 'right', 'bottom'] as const) assert(Math.abs(normal[side] - after[side]) < 1e-12);
});

test('a short final abstract line wins over earlier full lines when the pointer ends just beyond its text', () => {
  // Measured from the reported PDF at fit-to-width: native selection stopped
  // three lines early at a container offset rather than the final text node.
  const boxes = [
    { left: 140.8, top: 432.7, right: 462.5, bottom: 440 },
    { left: 140.8, top: 441.2, right: 462.5, bottom: 448.4 },
    { left: 140.8, top: 449.7, right: 462.5, bottom: 456.9 },
    { left: 140.8, top: 458.1, right: 317.1, bottom: 465.4 },
  ];
  assert.equal(nearestPdfTextBox(boxes, 319, 462), 3);
  assert.equal(nearestPdfTextBox(boxes, 139, 462), 3);
  assert.equal(nearestPdfTextBox(boxes, 240, 445), 1);
});

test('indentation, formula fragments and adjacent columns resolve from geometry rather than DOM order', () => {
  const boxes = [
    { left: 320, top: 100, right: 500, bottom: 110 },
    { left: 100, top: 112, right: 300, bottom: 122 },
    { left: 108, top: 100, right: 300, bottom: 110 },
  ];
  assert.equal(nearestPdfTextBox(boxes, 102, 104), 2);
  assert.equal(nearestPdfTextBox(boxes, 302, 117), 1);
  assert.equal(nearestPdfTextBox(boxes, 322, 104), 0);
  assert.equal(nearestPdfTextBox([], 1, 1), null);
  assert.equal(nearestPdfTextBox([{ left: NaN, top: 0, right: 1, bottom: 1 }], 1, 1), null);
});

test('caret boxes support zoom, scroll offsets and rotated text with zero-height or zero-width caret lines', () => {
  const carets = [0, 1, 2, 3].map(offset => ({ left: 50 + offset * 8, right: 50 + offset * 8, top: 100, bottom: 114 }));
  assert.equal(nearestPdfTextBox(carets, 67, 108), 2);
  const scaled = carets.map(b => ({ left: b.left * 1.5 - 40, right: b.right * 1.5 - 40, top: b.top * 1.5 - 90, bottom: b.bottom * 1.5 - 90 }));
  assert.equal(nearestPdfTextBox(scaled, 67 * 1.5 - 40, 108 * 1.5 - 90), 2);
  const rotated = carets.map(b => ({ left: b.top, right: b.bottom, top: b.left, bottom: b.right }));
  assert.equal(nearestPdfTextBox(rotated, 108, 67), 2);
});

test('caret offsets retain complete Chinese characters, combining marks, emoji and UTF-16 annotation offsets', () => {
  const text = '摘e\u0301要👨‍👩‍👧‍👦𝛿';
  const offsets = pdfCaretOffsets(text);
  assert.deepEqual(offsets.map((end, i) => text.slice(offsets[i - 1] ?? 0, end)).slice(1), ['摘', 'e\u0301', '要', '👨‍👩‍👧‍👦', '𝛿']);
  assert.equal(offsets.at(-1), text.length);
  assert.deepEqual(pdfCaretOffsets(''), [0]);
});

const page = { left: 0, top: 0, right: 600, bottom: 600 };
const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });

test('inline letters and scripts form one band per selected line without filling a gutter', () => {
  const line = [box(25, 20, 80, 40), box(83, 19, 91, 40), box(91, 30, 96, 44),
    box(99, 20, 145, 40), box(146, 17, 151, 31), box(154, 20, 178, 40)];
  const nextLine = box(20, 48, 126, 69), otherColumn = box(220, 20, 265, 41);
  const bands = pdfHighlightBoxes([...line, nextLine, otherColumn], page);
  assert.equal(bands.length, 3);
  assert.equal(bands[0].left, 25 / 600);
  assert.equal(bands[0].right, 178 / 600);
  assert(bands[0].bottom >= (44 - (44 - 30) * .1) / 600, 'preserve the smaller subscript descender');
  assert(bands[0].bottom < bands[1].top);
  assert(bands[0].right < bands[2].left);
});

test('a located inline PDF image can bridge selected text, while an empty gap or an unselected glyph cannot', () => {
  const left = box(20, 20, 51, 40), right = box(80, 20, 130, 40);
  const formula = box(53, 23, 78, 42);
  assert.equal(pdfHighlightBoxes([left, right], page).length, 2);
  assert.equal(pdfHighlightBoxes([left, right], page, false, [], [formula]).length, 1);
  assert.equal(pdfHighlightBoxes([left], page, false, [], [formula])[0].right, left.right / 600);
  assert.equal(pdfHighlightBoxes([left, right], page, false, [], [page]).length, 2);
  assert.equal(pdfHighlightBoxes([left, box(57, 20, 82, 40)], page, false, [box(52, 21, 56, 39)]).length, 2);
  const positions = [.1, .3, .1, .6, .5, .3, 0, .2, .1, .4, .3, .1];
  assert.deepEqual(pdfImageBoxes(positions), [box(.1, .3, .5, .6)]);
});

test('overlapping body strokes share row edges without stretching endpoints, scripts, other lines or columns', () => {
  const rects = [box(10, 0, 60, 21), box(30, 2, 90, 20), box(55, 1, 100, 20),
    box(47, 15, 52, 25), box(10, 26, 100, 46), box(130, 1, 150, 20)];
  const expected = [box(10, 0, 60, 21), box(30, 0, 90, 21), box(55, 0, 100, 21), ...rects.slice(3)];
  const turn = (b: typeof page) => box(b.top, b.left, b.bottom, b.right);
  const rotated = rects.map(turn).reverse();
  alignPdfHighlightRows(rotated, true);
  alignPdfHighlightRows(rects);
  assert.deepEqual(rects, expected);
  assert.deepEqual(rotated, expected.map(turn).reverse());
});
