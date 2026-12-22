import { t } from '../i18n/locale';

// Only dispatch to the foreground application document. No global OS input.
const controls = 'button,summary,label,a[href],input,textarea,select,[role=button],[role=tab],[contenteditable=true],[tabindex]';
const pointerId = 0x4a17;
type Point = { x: number; y: number };

function dispatch(node: Element, type: string, at: Point, down: boolean, relatedTarget?: Element | null) {
  const init = {
    bubbles: true, cancelable: true, composed: true, view: node.ownerDocument.defaultView,
    pointerType: 'mouse', pointerId, isPrimary: true, buttons: down ? 1 : 0, button: type === 'pointermove' ? -1 : 0,
    detail: type === 'click' ? 1 : 0, clientX: at.x, clientY: at.y, relatedTarget,
  };
  return node.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, init) : new MouseEvent(type, init));
}

function positionCaret(target: HTMLElement, at: Point) {
  if (!target.isContentEditable) return;
  const pos = document.caretPositionFromPoint?.(at.x, at.y);
  if (pos && target.contains(pos.offsetNode)) document.getSelection()?.collapse(pos.offsetNode, pos.offset);
}

export function changeNativeSelect(select: HTMLSelectElement, step: number) {
  for (let i = select.selectedIndex + step; select.options[i]; i += step) {
    if (select.options[i].matches(':disabled')) continue;
    select.selectedIndex = i;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    break;
  }
}

export function virtualPointer() {
  const dot = document.createElement('div');
  dot.className = 'reader-gamepad-cursor';
  dot.hidden = true;
  dot.setAttribute('aria-hidden', 'true');
  document.body.append(dot);
  let hover: Element | null = null;
  let hold: { node: Element; from: Point; crop: boolean; moved: boolean } | undefined;
  let dragBar: ((at: Point) => void) | undefined;
  const point = { x: 0, y: 0 };
  let notice: HTMLElement | undefined, noticeTimer: number | undefined;

  function dismissNotice() {
    window.clearTimeout(noticeTimer);
    notice?.remove();
    notice = undefined;
  }
  function preventFilePicker(event: MouseEvent) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
    event.preventDefault();
    dismissNotice();
    notice = document.createElement('div');
    notice.className = 'toast gamepad-file-notice';
    notice.setAttribute('role', 'status');
    notice.textContent = t('选择本地文件需要使用鼠标或键盘。');
    // Native dialogs sit above the app's normal toast layer.
    (input.closest('dialog[open], :popover-open') ?? document.body).append(notice);
    noticeTimer = window.setTimeout(dismissNotice, 3500);
  }

  function release(cancel = false) {
    if (dragBar) { dragBar = undefined; return; }
    if (!hold) return;
    const { node, crop, moved } = hold;
    hold = undefined;
    if (cancel || !node.isConnected) {
      dispatch(node, 'pointercancel', point, false);
      return;
    }
    dispatch(node, 'pointerup', point, false);
    dispatch(node, 'mouseup', point, false);
    if (crop || moved) return;
    const control = node.closest<HTMLElement>(controls) ?? node;
    if (control.contains(document.elementFromPoint(point.x, point.y))) {
      // File buttons synchronously click their hidden input. Intercept only
      // that nested click, never a real click or a previously opened document.
      document.addEventListener('click', preventFilePicker, true);
      try { dispatch(node, 'click', point, false); }
      finally { document.removeEventListener('click', preventFilePicker, true); }
    }
  }
  function move(node: Element | null) {
    if (dragBar) { dragBar(point); return; }
    if (hold) {
      const { from } = hold;
      hold.moved ||= Math.hypot(from.x - point.x, from.y - point.y) > 5;
      dispatch(hold.node, 'pointermove', point, true);
      dispatch(hold.node, 'mousemove', point, true);
      return;
    }
    if (node !== hover) {
      if (hover) {
        dispatch(hover, 'pointerout', point, false, node);
        dispatch(hover, 'mouseout', point, false, node);
      }
      if (node) {
        dispatch(node, 'pointerover', point, false, hover);
        dispatch(node, 'mouseover', point, false, hover);
      }
      hover = node;
    }
    if (node) {
      dispatch(node, 'pointermove', point, false);
      dispatch(node, 'mousemove', point, false);
    }
  }
  function press(node: Element) {
    if (hold) return;
    const control = node.closest<HTMLElement>(controls);
    if (control?.matches(':disabled,[aria-disabled=true]')) return;
    const crop = node.closest('.figure-crop-layer');
    hold = { node: crop ?? node, from: { ...point }, crop: !!crop, moved: false };
    if (dispatch(hold.node, 'pointerdown', point, true) && dispatch(hold.node, 'mousedown', point, true)) {
      control?.focus({ preventScroll: true });
      if (control) positionCaret(control, point);
    }
  }
  function draw(layer: Element | null, rect?: DOMRect, ox = 0, oy = 0) {
    const parent = layer ?? document.body;
    if (dot.parentNode !== parent) parent.appendChild(dot);
    dot.hidden = false;
    dot.style.transform = 'translate3d(' + point.x + 'px,' + point.y + 'px,0)';
    dot.dataset.valid = String(!!rect);
    if (rect) {
      dot.style.setProperty('--glyph-left', ox + rect.left - point.x + 'px');
      dot.style.setProperty('--glyph-bottom', oy + rect.bottom - point.y + 'px');
      dot.style.setProperty('--glyph-width', Math.max(4, rect.width) + 'px');
    }
  }
  function hide() {
    release(true);
    if (hover) move(null);
    dot.hidden = true;
    if (dot.parentNode !== document.body) document.body.append(dot);
  }
  return { point, move, press, release, draw, hide, dot,
    grabBar(node: Element, at: Point) {
      dragBar = scrollbarDrag(node, at, point);
      return !!dragBar;
    },
    dispose() { dismissNotice(); dot.remove(); },
    get dragging() { return !!hold || !!dragBar; }, get cropping() { return !!hold?.crop; } };
}

type Axis = 'x' | 'y';

function scrollable(el: Element, axis: Axis) {
  const x = axis === 'x';
  const size = x ? el.clientWidth : el.clientHeight;
  if (!size || (x ? el.scrollWidth : el.scrollHeight) <= size) return false;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !!style && /^(auto|scroll|overlay)$/.test(x ? style.overflowX : style.overflowY);
}

// Each axis has its own owner. Keep it at either end of the range too.
export function scrollSurface(node: Element | null, boundary?: Element | null, axis: Axis = 'y') {
  if (boundary && !boundary.contains(node)) return;
  for (let el = node; el; el = el.parentElement) {
    if (scrollable(el, axis)) return el;
    if (el === boundary) break;
  }
}

// Only used at the start of an unaimed pan. Never look through a floating
// window, or choose an offscreen equation in a long answer.
export function visiblePanTarget(area: Element) {
  if (scrollable(area, 'x')) return area;
  const frame = area.getBoundingClientRect();
  const middle = (frame.top + frame.bottom) / 2;
  let best: Element | undefined, distance = Infinity;
  for (const item of area.querySelectorAll(
    '.paste-math, .paste-table, .katex-display, [data-inline-math-overflow], [data-type="block-math"], pre, [data-streamdown="table-wrapper"] > div, .source-pdf-scroll, .source-formula, .wiki-formula-preview'
  )) {
    if (!scrollable(item, 'x')) continue;
    const rect = item.getBoundingClientRect();
    const top = Math.max(rect.top, frame.top), bottom = Math.min(rect.bottom, frame.bottom);
    const y = (top + bottom) / 2;
    if (bottom <= top || Math.abs(y - middle) >= distance) continue;
    const hit = area.ownerDocument.elementFromPoint((rect.left + rect.right) / 2, y);
    if (!hit || !item.contains(hit)) continue;
    best = item;
    distance = Math.abs(y - middle);
  }
  return best;
}

// Synthetic pointer events cannot move a native scrollbar. Hit-test only
// the reserved gutter (never text or an overlay scrollbar with no gutter).
function scrollbarDrag(node: Element, at: Point, pointer: Point) {
  for (const axis of ['x', 'y'] as const) {
    const el = scrollSurface(node, null, axis);
    if (!el) continue;
    const r = el.getBoundingClientRect(), style = getComputedStyle(el);
    const x = at.x - r.left, y = at.y - r.top;
    const left = el.clientLeft, top = el.clientTop;
    const right = left + el.clientWidth, bottom = top + el.clientHeight;
    const horizontal = axis === 'x';
    const rtl = style.direction === 'rtl';
    const [lo, hi] = horizontal ? [bottom, r.height - parseFloat(style.borderBottomWidth)]
      : rtl ? [parseFloat(style.borderLeftWidth), left] : [right, r.width - parseFloat(style.borderRightWidth)];
    const across = horizontal ? y : x;
    if (hi - lo < 1 || across < lo || across >= hi) continue;
    const track = horizontal ? el.clientWidth : el.clientHeight;
    const extent = horizontal ? el.scrollWidth : el.scrollHeight;
    const start = horizontal ? pointer.x : pointer.y;
    const position = horizontal ? x - left : y - top;
    if (position < 0 || position >= track) continue;
    const origin = horizontal && rtl ? extent - track : 0;
    let offset = (horizontal ? el.scrollLeft : el.scrollTop) + origin;
    const scale = extent / track;
    if (position * scale < offset || position * scale > offset + track) {
      offset = Math.min(extent - track, Math.max(0, position * scale - track / 2));
    }
    const move = (point: Point) => {
      if (!el.isConnected) return;
      const value = offset + ((horizontal ? point.x : point.y) - start) * scale - origin;
      if (horizontal) el.scrollLeft = value;
      else scrollAnswer(el, value);
    };
    move(pointer);
    return move;
  }
}

export function scrollAnswer(node: Element, top: number) {
  node.scrollTop = top;
  if (node.matches('.annotation-card-scroll, .sub-annotation-scroll, .chat-viewport')) node.dispatchEvent(new Event('learn:scroll-answer'));
}
