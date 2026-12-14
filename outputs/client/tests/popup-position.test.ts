import assert from 'node:assert/strict';
import test from 'node:test';
import { annotationPopupPosition, besideSelection, constrainPopup, resizePopup, selectionToolbarPosition, defaultPopupBounds, popupHeightLimit } from '../src/components/popup-position';
import { shouldFollowStream } from '../src/hooks/useStreamingScroll';

test('a note or translation keeps the source visible on either side and above or below a wide line', () => {
  const viewport = { width: 970, height: 740, top: 56 };
  const source = { left: 485, right: 596, top: 598, bottom: 623 };
  const note = annotationPopupPosition(source, viewport, 360);
  assert.ok(note.left >= 12 && note.left + note.width < source.left);
  const left = { ...source, left: 90, right: 170 };
  assert.ok(annotationPopupPosition(left, viewport).left > left.right);
  for (const height of [87, 360, 510]) {
    const size = { width: 390, height };
    const wide = { left: 90, right: 900, top: 654, bottom: 679 };
    const above = besideSelection(wide, viewport, size);
    assert.ok(above.top >= viewport.top && above.top + height < wide.top);
    const below = besideSelection({ ...wide, top: 60, bottom: 82 }, viewport, size);
    assert.ok(below.top > 82 && below.top + height <= viewport.height - 12);
  }
});

test('wide highlights leave room for reopened and growing answers without shrinking small viewports', () => {
  const view = { width: 1280, height: 820, top: 56 };
  const line = { left: 382, right: 990, top: 230, bottom: 250.25 };
  const reopened = annotationPopupPosition(line, view, 600, undefined, true);
  assert.ok(reopened.top > line.bottom && reopened.top + reopened.maxHeight <= 808);
  assert.ok(reopened.maxHeight >= 500);
  const live = annotationPopupPosition(line, view, 700);
  assert.equal(live.maxHeight, 360);
  assert.equal(live.answerMaxHeight, reopened.maxHeight);
  const lower = annotationPopupPosition({...line, top: 590, bottom: 622}, view, 600, undefined, true);
  assert.ok(lower.top >= view.top && lower.top + lower.maxHeight < 590);
  assert.equal(annotationPopupPosition(line, {...view, height: 600}, 500, undefined, true).maxHeight, 468);
  assert.equal(annotationPopupPosition({...line, right: 500}, view, 600, undefined, true).answerMaxHeight, undefined);
});

test('a reopened annotation fits beside the source when there is room for the reading width', () => {
  const view = { width: 1100, height: 800, top: 56 };
  const source = { left: 184, right: 634, top: 111, bottom: 130 };
  const reopened = annotationPopupPosition(source, view, 570, undefined, true);
  assert.equal(reopened.width, 440);
  assert.equal(reopened.left, 648);
  assert.equal(reopened.left + reopened.width, view.width - 12);
  assert.equal(annotationPopupPosition(source, view).width, 390);
});

test('wrapped controls raise the manual minimum, without exceeding a small viewport', () => {
  const view = { width: 760, height: 550, top: 56 };
  const rect = { left: 45, top: 75, width: 260, height: 440 };
  const resized = resizePopup(rect, 'n', { left: 0, top: 400 }, view, 352);
  assert.equal(resized.height, 352);
  assert.equal(resized.top + resized.height, rect.top + rect.height);
  assert.equal(popupHeightLimit(view, 275, undefined, 180, 352), 352);
  assert.equal(popupHeightLimit(view, 275, 550, 420, 352), 420);
  assert.equal(popupHeightLimit({ ...view, height: 310 }, 275, undefined, 180, 352), 242);
});

test('resizing a one-line translation horizontally preserves its natural height and top', () => {
  const view = { width: 1140, height: 762, top: 56 };
  const rect = { left: 300, top: 662, width: 390, height: 87 };
  for (const edge of ['e', 'w'] as const) {
    const result = resizePopup(rect, edge, { left: 50, top: 30 }, view);
    assert.equal(result.top, rect.top);
    assert.equal(result.height, rect.height);
  }
});

test('default reader popups leave the paper visible on both large and narrow viewports', () => {
  assert.deepEqual(defaultPopupBounds(1200, 900), { width: 390, maxHeight: 360 });
  assert.deepEqual(defaultPopupBounds(320, 450), { width: 296, maxHeight: 225 });
  assert.deepEqual(defaultPopupBounds(20, 1), { width: 1, maxHeight: 1 });
});

test('a live answer can grow beyond the opening limit within the viewport or its dock, unless resized by hand', () => {
  const screen = {width: 1140, height: 762, top: 56};
  const compact = defaultPopupBounds(screen.width, screen.height).maxHeight;
  assert.equal(popupHeightLimit(screen, compact), 360);
  assert.equal(popupHeightLimit(screen, compact, screen.height), 694);
  assert.equal(popupHeightLimit(screen, compact, 430), 430);
  assert.equal(popupHeightLimit(screen, compact, screen.height, 270), 270);
  assert.equal(popupHeightLimit({...screen,height:390}, compact, screen.height, 650), 322);
});

test('an incoming chunk can fill a screen without detaching the reading position', () => {
  assert.equal(shouldFollowStream(true, 100, 100, 850), true);
  assert.equal(shouldFollowStream(true, 850, 660, 850), false);
  assert.equal(shouldFollowStream(false, 660, 660, 1200), false);
  assert.equal(shouldFollowStream(false, 660, 1198, 1200), true);
  assert.equal(shouldFollowStream(true, 220, 400, 220), false);
});

test('the selection toolbar sits outside an entire multiline selection, including at the top of the reader', () => {
  const size = { width: 164, height: 40 }, area = { left: 250, right: 700, top: 80, bottom: 580 };
  const middle = { left: 270, right: 680, top: 245, bottom: 360 };
  const above = selectionToolbarPosition(middle, area, size);
  assert(above.top + size.height < middle.top);
  const nearToolbar = { ...middle, top: 90, bottom: 195 };
  const below = selectionToolbarPosition(nearToolbar, area, size);
  assert(below.top > nearToolbar.bottom);
  assert(below.left >= area.left && below.left + size.width <= area.right);
});

test('dragging a note to a window edge keeps the header and close button inside the viewport', () => {
  const size = { width: 390, height: 440 }, viewport = { width: 1200, height: 900 };
  assert.deepEqual(constrainPopup({ left: -200, top: -100 }, size, viewport), { left: 12, top: 12 });
  assert.deepEqual(constrainPopup({ left: 1500, top: 1100 }, size, viewport), { left: 798, top: 448 });
  assert.deepEqual(constrainPopup({ left: 400, top: 100 }, size, viewport), { left: 400, top: 100 });
});

test('resizing each physical corner preserves the opposite edge and a usable minimum', () => {
  const rect = { left: 100, top: 100, width: 390, height: 440 }, viewport = { width: 1200, height: 900 };
  assert.deepEqual(resizePopup(rect, 'se', { left: 100, top: 80 }, viewport), { left: 100, top: 100, width: 490, height: 520 });
  assert.deepEqual(resizePopup(rect, 'nw', { left: -50, top: -50 }, viewport), { left: 50, top: 50, width: 440, height: 490 });
  const minimum = resizePopup(rect, 'nw', { left: 900, top: 900 }, viewport);
  assert.equal(minimum.width, 260); assert.equal(minimum.height, 180); assert.equal(minimum.left + minimum.width, 490); assert.equal(minimum.top + minimum.height, 540);
  const small = resizePopup(rect, 'se', { left: 900, top: 900 }, { width: 320, height: 300 });
  assert.ok(small.left >= 12 && small.top >= 12 && small.left + small.width <= 308 && small.top + small.height <= 288);
});

test('a growing answer or smaller viewport repositions the note without putting its header offscreen', () => {
  assert.deepEqual(constrainPopup({ left: 700, top: 400 }, { width: 390, height: 560 }, { width: 1000, height: 700 }), { left: 598, top: 128 });
  assert.deepEqual(constrainPopup({ left: 700, top: 400 }, { width: 390, height: 560 }, { width: 320, height: 400 }), { left: 12, top: 12 });
});

test('a toolbar inset reserves space for an automatically placed card', () => {
  const rect = { left: 12, top: 150, width: 296, height: 260 };
  const viewport = { width: 320, height: 440, top: 112 };
  assert.deepEqual(constrainPopup({ left: 12, top: 0 }, rect, viewport), { left: 12, top: 112 });
  assert.deepEqual(resizePopup(rect, 'n', { left: 0, top: -150 }, viewport), { left: 12, top: 112, width: 296, height: 298 });

  const short = resizePopup(rect, 'se', { left: 0, top: 20 }, { ...viewport, height: 280 });
  assert.deepEqual(short, { left: 12, top: 112, width: 296, height: 156 });
});
