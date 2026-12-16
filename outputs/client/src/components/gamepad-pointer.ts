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
    dispose() { dismissNotice(); dot.remove(); },
    get dragging() { return !!hold; }, get cropping() { return !!hold?.crop; } };
}

// Prefer the smallest scrollable control under the cursor. A scrollable
// surface keeps ownership at either end so motion never spills into the PDF.
export function scrollSurface(node: Element | null, boundary?: Element | null) {
  for (let el = node; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) return el;
    if (el === boundary) break;
  }
}

export function scrollAnswer(node: Element, top: number) {
  node.scrollTop = top;
  if (node.matches('.annotation-card-scroll, .sub-annotation-scroll')) node.dispatchEvent(new Event('learn:scroll-answer'));
}
