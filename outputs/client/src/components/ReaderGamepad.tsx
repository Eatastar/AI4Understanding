import { useEffect, useEffectEvent, useLayoutEffect, type RefObject } from 'react';
import { adjacentGlyph, betweenGlyphs, expandPassage, glyphAt, readerSelections, selectionOwner, type ReaderGlyph } from './reader-selection';
import { connectedPad, controllerGestures } from '../adapters/gamepad';
import { changeNativeSelect, scrollAnswer, scrollSurface, virtualPointer, visiblePanTarget } from './gamepad-pointer';
import './reader-gamepad.css';

interface Props {
  viewport: RefObject<HTMLElement | null>;
  frame?: Document | null;
  documentId: string;
  pageKey?: string;
  position: number;
  disabled: boolean;
  openId: string | null;
  onStep: (delta: number) => void;
  onCapture?: () => void;
  onNavigate: (open: boolean) => void;
}

type Navigate = (target: 'home' | 'split' | 'wiki' | 'cards') => void;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const scrollArea = '.annotation-card-scroll, .sub-annotation-scroll';
const scrollPanel = '.annotation-card, .sub-annotation-card, .wiki-reference-panel, .reader-navigation, .reader-settings, .chat-viewport, .wiki-scroll, .main-composer';
const cardSelector = '.annotation-card[data-annotation-id], .sub-annotation-card[data-sub-annotation]';
const click = (root: Element | null | undefined, selector: string) => root?.querySelector<HTMLElement>(selector)?.click();
const visible = (element: Element) => !!element.getClientRects().length && !element.closest('[inert],[aria-hidden=true]');

function activeCard() {
  let current: HTMLElement | undefined, order = -Infinity;
  for (const item of document.querySelectorAll<HTMLElement>(cardSelector)) {
    if (!visible(item)) continue;
    const z = Number(item.closest<HTMLElement>('.annotation-popup')?.style.zIndex) || 0;
    if (z >= order) { current = item; order = z; }
  }
  return current;
}

function topDialog() {
  return document.activeElement?.closest<HTMLElement>('dialog[open],[aria-modal=true]')
    ?? Array.from(document.querySelectorAll<HTMLElement>('dialog[open],[aria-modal=true]')).filter(visible).at(-1);
}

// The reader owns anchors and navigation. A single input loop above all
// views keeps the pointer alive when a reader, menu or card is replaced.
let reader: Props | undefined;
export function ReaderGamepad(props: Props) {
  useLayoutEffect(() => {
    reader = props;
    return () => { if (reader === props) reader = undefined; };
  });
  return null;
}

export function AppGamepad({ onNavigate }: { onNavigate: Navigate }) {
  const navigate = useEffectEvent(onNavigate);
  useEffect(() => {
    if (typeof navigator.getGamepads === 'function') return attachGamepad(navigate);
  }, []);
  return null;
}

function attachGamepad(navigate: Navigate) {
  const pointer = virtualPointer(), p = pointer.point;
  const caption = window.learnSomething?.padCaption;
  let inCaption = false, captionHeld = false;
  function leaveCaption() {
    if (inCaption) caption?.('hide');
    inCaption = captionHeld = false;
  }
  let read = controllerGestures(), raf = 0, lastInput = -Infinity, aiming = false, scrollHidden = false;
  let start: ReaderGlyph | undefined, preview: Range | undefined, level = 0;
  let positioned = false;
  let frameDoc: Document | null = null, lastCard: HTMLElement | undefined, lastDialog: Element | undefined;
  let deleting: HTMLElement | undefined, dictation: { from?: HTMLElement; until: number } | undefined;
  let sourceId: string | undefined, auto = false, speed = 48, rest = 0;
  let pan: { area: Element; target?: Element; rest: number } | undefined;
  let pointerButton: Element | undefined;
  let peek: { surface: Element; x: number; y: number; cards: [Element, number][] } | undefined;
  let browse: { position: number; x: number; y: number; commit: boolean } | undefined;
  const marks = new WeakMap<Element, number>();

  function clearSelection() {
    if (preview) {
      const selection = preview.startContainer.ownerDocument?.getSelection();
      if (selection?.rangeCount && selection.getRangeAt(0) === preview) selection.removeAllRanges();
    }
    start = preview = undefined;
    level = 0;
  }
  function hide() {
    leaveCaption();
    clearSelection();
    pointer.hide();
    aiming = auto = scrollHidden = false;
    pan = undefined;
    rest = 0;
  }
  function endPeek() {
    document.documentElement.removeAttribute('data-gamepad-peek');
    if (!peek) return;
    if (peek.surface.isConnected) peek.surface.scrollTo(peek.x, peek.y);
    for (const [card, top] of peek.cards) if (card.isConnected) scrollAnswer(card, top);
    peek = undefined;
  }
  function endBrowse() {
    const mark = browse;
    browse = undefined;
    if (!mark || mark.commit || !reader || reader.documentId !== sourceId) return;
    const { position, x, y } = mark;
    const id = sourceId;
    if (mark.position !== reader.position) reader.onStep(mark.position - reader.position);
    let attempts = 0;
    function restore() {
      if (!reader || reader.documentId !== id || browse || ++attempts > 45) return;
      const surface = reader.frame === undefined ? reader.viewport.current : reader.frame?.scrollingElement;
      if (reader.position !== position || !surface || surface.scrollHeight < y + surface.clientHeight - 1) {
        requestAnimationFrame(restore);
      } else surface.scrollTo(x, y);
    }
    requestAnimationFrame(restore);
  }
  function reset() {
    endPeek();
    endBrowse();
    hide();
    positioned = false;
    dictation = deleting = undefined;
    document.documentElement.removeAttribute('data-gamepad-reading');
    frameDoc?.documentElement?.removeAttribute('data-gamepad-reading');
  }
  // Synthetic clicks don't change the browser's keyboard modality. Mark only
  // the button receiving pointer focus, including a menu's restored trigger.
  // Keep the real focus for Tab, text entry, selects and D-pad navigation.
  function clearButtonMark() {
    pointerButton?.removeAttribute('data-gamepad-click');
    pointerButton = undefined;
  }
  function markButton() {
    clearButtonMark();
    const el = document.activeElement;
    if (!document.documentElement.hasAttribute('data-gamepad-reading') ||
        !el?.matches('button, summary, a[href], [role=button], [role=tab], [role=menuitem], [role=separator], .annotation-card-header, input:is([type=checkbox],[type=radio])') ||
        el.matches('.annotation-choice-button')) return;
    el.setAttribute('data-gamepad-click', '');
    pointerButton = el;
  }
  function realInput(event: Event) {
    // Moving the native window underneath a stationary mouse causes trusted
    // pointermove events. A pointer press or blur still cancels the drag.
    if (captionHeld && event.type === 'pointermove') return;
    if (event.isTrusted && event.type === 'keydown') clearButtonMark();
    if (event.type === 'wheel' || event.isTrusted) reset();
  }
  const events = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const;
  function listen(owner: Document, active: boolean) {
    for (const type of events) {
      if (active) owner.addEventListener(type, realInput, { capture: true, passive: true });
      else owner.removeEventListener(type, realInput, true);
    }
  }
  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
    read = controllerGestures();
    reset();
  }
  function resume() {
    if (!raf && !document.hidden && document.hasFocus() && connectedPad()) raf = requestAnimationFrame(tick);
  }
  function refresh() { pause(); resume(); }

  function tick(time: number) {
    raf = 0;
    const pad = connectedPad();
    if (!pad || document.hidden || !document.hasFocus()) { pause(); return; }
    raf = requestAnimationFrame(tick);
    // React can remove a modal (and its top-layer cursor) between samples.
    if (!pointer.dot.isConnected || pointer.dot.closest('dialog:not([open])')) hide();
    const input = read(pad, time);
    if (!input) { reset(); return; }
    const { vertical, horizontal, dx, dy, select, back, voice, remove, send, turn, nudge, row, elapsed, combo } = input;
    if (!horizontal || dx || dy || nudge || row) pan = undefined;
    const { viewport, frame, documentId } = reader ?? {};
    if (sourceId !== documentId) { reset(); sourceId = documentId; }
    if (frameDoc !== (frame ?? null)) {
      if (frameDoc) {
        listen(frameDoc, false);
        frameDoc.documentElement?.removeAttribute('data-gamepad-reading');
        frameDoc.defaultView?.removeEventListener('focus', resume);
      }
      frameDoc = frame ?? null;
      if (frameDoc) {
        listen(frameDoc, true);
        frameDoc.defaultView?.addEventListener('focus', resume);
        frameDoc.documentElement?.toggleAttribute('data-gamepad-reading', document.documentElement.hasAttribute('data-gamepad-reading'));
      }
      clearSelection();
    }
    const action = dx || dy || vertical || horizontal || nudge || row || select || back || voice || remove || send || turn ||
      input.star || input.peek || input.restore || input.latest || input.translate || input.capture || input.temporary ||
      input.browse || combo !== undefined;
    if (!action && !auto && !peek && !browse && !pointer.dragging && !dictation && !captionHeld) {
      // Keep the user's explicit aim. Hiding the idle cursor must not turn
      // the next click into an implicit Send or Confirm.
      if (time - lastInput > 4200 && !start && (!pointer.dot.hidden || inCaption)) {
        leaveCaption();
        pointer.hide();
      }
      return;
    }
    if (action) lastInput = time;
    if (start && (!readerSelections.has(start.page) || !start.page.isConnected || !start.page.contains(start.range.startContainer))) clearSelection();
    if (!document.documentElement.hasAttribute('data-gamepad-reading')) {
      document.documentElement.setAttribute('data-gamepad-reading', '');
      markButton();
    }
    frameDoc?.documentElement?.toggleAttribute('data-gamepad-reading', true);
    const view = viewport?.current;
    const root = view?.closest<HTMLElement>('.document-reader');
    const surface = view && visible(view) ? (frame === undefined ? view : frame?.scrollingElement) : null;
    const dialog = topDialog();
    const card = activeCard();
    if (card !== lastCard || dialog !== lastDialog) {
      if (dialog !== lastDialog) positioned = false;
      hide();
      lastCard = card;
      lastDialog = dialog;
    }
    const translation = document.querySelector<HTMLElement>('.translation-result');
    const chooser = document.querySelector<HTMLElement>('[data-reader-choices], .sub-annotation-choices');
    const popover = document.querySelector<HTMLElement>(':popover-open');
    const guide = root?.querySelector<HTMLDialogElement>('.gamepad-guide') ?? document.querySelector<HTMLDialogElement>('.gamepad-guide');
    const body = card?.querySelector<HTMLElement>(scrollArea);
    const focus = document.activeElement;
    const chatSelector = '.main-composer, .inquiry-search-form';
    const chat = !card && !dialog && (voice || select || send || back)
      ? (aiming ? document.elementFromPoint(p.x, p.y)?.closest(chatSelector) : focus?.closest(chatSelector)) ??
        (!surface ? Array.from(document.querySelectorAll(chatSelector)).find(visible) : null)
      : null;
    const mic = (voice || select || send || back ? document.querySelector<HTMLButtonElement>('[data-voice-button][aria-pressed=true]') : null)
      ?? (card ?? chat)?.querySelector<HTMLButtonElement>('[data-voice-button]');
    const recording = mic?.getAttribute('aria-pressed') === 'true';
    if (dictation) {
      if (time > dictation.until || dialog || back || recording) dictation = undefined;
      else if (card && card !== dictation.from && mic) { dictation = undefined; mic.click(); return; }
    }
    if (deleting && deleting !== card) deleting = undefined;
    if (dialog && deleting && dialog.dataset.annotationRemoval &&
        dialog.dataset.annotationRemoval === (deleting.dataset.subAnnotation ?? deleting.dataset.annotationId)) {
      if (back || select && !aiming && !input.modifier) {
        deleting = undefined;
        click(dialog, back ? '.secondary-button:enabled' : '[data-confirm-action]:enabled');
        return;
      }
    } else if (dialog || !remove) deleting = undefined;
    if (dialog === guide && guide) {
      if (back || send) { guide.close(); return; }
      if (voice) {
        if (guide.scrollTop === 0) click(guide, 'input[data-online-dictation]');
        else guide.scrollTop = 0;
        return;
      }
    }
    if (dialog && back) {
      if (dialog instanceof HTMLDialogElement) {
        if (dialog.requestClose) dialog.requestClose();
        else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
      } else focus?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return;
    }
    if (!dialog && !popover && !recording && combo !== undefined) {
      hide();
      endPeek();
      endBrowse();
      if (combo === 4) navigate('split');
      if (combo === 5) navigate('home');
      if (combo === 12) navigate('wiki');
      if (combo === 15) navigate('cards');
      if (surface && (combo === 13 || combo === 14)) {
        reader?.onNavigate(true);
        click(root, '[data-reader-tab="' + (combo === 13 ? 'notes' : 'outline') + '"]');
      }
      if (surface && (combo === 6 || combo === 7))
        click(root, '.document-zoom-controls button:' + (combo === 6 ? 'first' : 'last') + '-child');
      return;
    }
    if (input.modifier) return;
    if (peek && (!input.peek || dialog)) { endPeek(); return; }
    if (!dialog && input.peek && surface && !pointer.dragging && !recording) {
      if (!peek) {
        hide();
        peek = { surface, x: surface.scrollLeft, y: surface.scrollTop,
          cards: Array.from(document.querySelectorAll(scrollArea), node => [node, node.scrollTop]) };
        document.documentElement.dataset.gamepadPeek = card ? 'cards' : 'page';
      }
      surface.scrollBy(horizontal * elapsed * 780, vertical * elapsed * 920);
      return;
    }
    if (!dialog && !popover && !chooser && !translation && !card && surface && !start && !reader?.disabled && input.browse) {
      if (!browse) {
        hide();
        browse = { position: reader!.position, x: surface.scrollLeft, y: surface.scrollTop, commit: false };
        reader?.onStep(input.browse);
      }
      if (select) browse.commit = true;
      if (vertical) surface.scrollTop += vertical * elapsed * 920;
      return;
    }
    if (browse && !input.browse) { endBrowse(); return; }
    if (chooser && !dialog && !popover) {
      const choices = Array.from(chooser.querySelectorAll<HTMLButtonElement>('.annotation-choice-button'));
      const index = choices.findIndex(item => item === focus);
      if (back) {
        hide();
        click(chooser, '.annotation-choice-header button, button:not(.annotation-choice-button)');
        return;
      }
      if (select && !aiming && index >= 0) { choices[index].click(); return; }
      if (row || nudge) {
        hide();
        const next = choices[clamp(index + (row || nudge), 0, choices.length - 1)];
        next?.focus({ preventScroll: true });
        next?.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
    const blocked = dialog || popover || chooser;
    const crop = root?.querySelector('.figure-crop-layer');
    if (!blocked && recording && (voice || select || send || back)) {
      if (back) mic.closest('.main-composer, .inquiry-search-form, .annotation-draft, .sub-annotation-composer')
        ?.querySelector<HTMLElement>('[data-voice-input]')?.blur();
      else if (voice || !mic.hasAttribute('data-online')) mic.click();
      return;
    }
    if (back) {
      const cancel = !!start || pointer.dragging;
      hide();
      if (popover instanceof HTMLElement) { popover.hidePopover(); return; }
      if (crop) reader?.onCapture?.();
      else if (translation) click(translation, '[data-translation-close]');
      else if (!cancel) {
        const menu = root?.querySelector<HTMLElement>('.reader-settings');
        if (menu) menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        else if (card) click(card, '[data-reader-close]');
        else if (root?.querySelector('.reader-navigation:not([hidden])')) reader?.onNavigate(false);
        else focus?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      return;
    }
    if (!blocked && input.temporary && translation) {
      click(translation, '[data-translation-close]');
      return;
    }
    if (!blocked && input.capture && !recording && (surface && !reader?.disabled || crop)) {
      hide();
      reader?.onCapture?.();
      return;
    }
    if (!blocked && !start && !recording && !translation && !crop) {
      if (!card && send && guide) { hide(); guide.showModal(); return; }
      if (card && remove) {
        const button = card.querySelector<HTMLButtonElement>('[data-reader-delete]:enabled');
        if (button) { hide(); deleting = card; button.click(); }
        return;
      }
      if (input.star && card) {
        const turn = aiming && document.elementFromPoint(p.x, p.y)?.closest('[data-follow-up-id]');
        click(turn && card.contains(turn) ? turn : card, 'button.annotation-star');
        return;
      }
      if (body && (input.latest || input.restore || turn)) {
        if (turn) {
          const y = body.getBoundingClientRect().top;
          const positions = [0, ...Array.from(body.querySelectorAll('[data-follow-up-id]'), el => el.getBoundingClientRect().top - y + body.scrollTop)];
          const dest = turn > 0 ? positions.find(pos => pos > body.scrollTop + 3)
            : positions.reverse().find(pos => pos < body.scrollTop - 3);
          scrollAnswer(body, dest ?? (turn > 0 ? body.scrollHeight : 0));
        } else if (input.latest) {
          if (body.scrollTop + body.clientHeight < body.scrollHeight - 1) marks.set(body, body.scrollTop);
          scrollAnswer(body, body.scrollHeight);
        } else if (marks.has(body)) scrollAnswer(body, marks.get(body)!);
        return;
      }
      if (!card && surface && input.latest) { auto = !auto; rest = 0; return; }
      if (!card && surface && turn && !reader?.disabled) { hide(); reader?.onStep(turn); return; }
      if (card && nudge && !aiming) {
        const slots = Array.from(card.querySelectorAll<HTMLButtonElement>('.annotation-slot-button'));
        const index = slots.findIndex(slot => slot.getAttribute('aria-pressed') === 'true');
        if (index >= 0) slots[index + nudge]?.click();
        return;
      }
      // On a visible text target X starts a fresh selection even inside an
      // existing highlight. Opening a note hides the pointer for dictation.
      if ((card || chat) && voice && (pointer.dot.hidden || !selectionOwner(document.elementFromPoint(p.x, p.y)))) {
        hide(); mic?.click(); return;
      }
      if (chat && select && !aiming && !dx && !dy && focus?.matches('[data-voice-input]')) {
        click(chat, chat.matches('.main-composer') ? '[data-voice-send]:enabled' : 'button[type=submit]:enabled');
        return;
      }
      if (card && (send || (select && !aiming && !dx && !dy))) {
        const input = card.querySelector<HTMLTextAreaElement>('textarea[data-voice-input]:enabled');
        if (input?.value.trim()) click(card, '[data-reader-send]:enabled');
        else input?.focus({ preventScroll: true });
        return;
      }
    }
    if (!start && (nudge || row) && focus instanceof HTMLSelectElement) {
      changeNativeSelect(focus, nudge || row);
      return;
    }
    if (auto && (blocked || start || card || !surface || translation || crop || dx || dy || select || voice || horizontal)) auto = false;
    const boost = !start && !pointer.dragging && !crop && !vertical ? input.boost : 0;
    if (vertical || horizontal || auto || boost) {
      let below = aiming ? document.elementFromPoint(p.x, p.y) : null;
      // An explicit aim can scroll the parent of an open child. A modal
      // always wins, even when the pointer is outside its bounds.
      const panel = blocked ?? below?.closest(scrollPanel) ?? translation ?? card;
      if (panel && !panel.contains(below)) below = null;
      if (below && below === view && frame) {
        const box = view.getBoundingClientRect();
        below = frame.elementFromPoint(p.x - box.left - view.clientLeft, p.y - box.top - view.clientTop);
      }
      const area = panel?.querySelector(scrollArea + ', .annotation-choice-list, .wiki-reference-list') ?? panel
        ?? surface ?? scrollSurface(focus) ?? Array.from(document.querySelectorAll('.wiki-scroll, .chat-viewport')).find(visible);
      const target = scrollSurface(below, panel) ?? area;
      // Keep the same strip for one continuous tilt, including at the ends.
      // Small off-axis movements should not scroll the equation out of view.
      if (horizontal && Math.abs(horizontal) * 4 >= Math.abs(vertical)) {
        if (!pan || pan.area !== area || pan.target?.isConnected === false) {
          const strip = scrollSurface(below, panel, 'x') ??
            (area === surface ? surface : !below && area ? visiblePanTarget(area) : undefined);
          const owner = area ?? strip;
          pan = owner ? { area: owner, target: strip ?? undefined, rest: 0 } : undefined;
        }
        if (pan?.target) {
          const delta = horizontal * elapsed * 940 + pan.rest;
          pan.rest = delta - Math.trunc(delta);
          if (Math.trunc(delta)) pan.target.scrollLeft += Math.trunc(delta);
        }
      }
      if (target && (auto || boost || vertical && Math.abs(vertical) * 4 >= Math.abs(horizontal))) {
        if (auto && vertical) speed = clamp(speed + vertical * elapsed * 135, 12, 260);
        const movement = auto ? speed : (vertical || boost * 2.4) * clamp(target.clientHeight * 1.65, 500, 1700);
        const pixels = movement * elapsed + rest;
        rest = pixels - Math.trunc(pixels);
        if (Math.trunc(pixels)) scrollAnswer(target, target.scrollTop + Math.trunc(pixels));
        if (auto && target.scrollTop + target.clientHeight >= target.scrollHeight - 1) auto = false;
      } else rest = 0;
    } else rest = 0;
    if (pointer.dragging && !pointer.cropping && !input.buttons[0]) {
      pointer.release();
      return;
    }
    // Keep the selection and last aim, but never redraw or click an invisible target while scrolling.
    if ((vertical || horizontal) && !dx && !dy && !pointer.dragging && !captionHeld) {
      leaveCaption();
      if (!pointer.dot.hidden) pointer.hide();
      scrollHidden = aiming;
      return;
    }
    if (scrollHidden && !dx && !dy && !nudge && !row) return;
    scrollHidden = false;
    if (!aiming && !dx && !dy && !nudge && !row && !input.translate && (!surface || !select && !voice || blocked)) return;
    // Re-enter near the previous highlight after closing a card. The hidden
    // cursor still cannot click until the reader actively points again.
    if (pointer.dot.hidden && !aiming && !positioned) {
      const bounds = view?.getBoundingClientRect();
      p.x = bounds && surface && !dialog ? bounds.left + bounds.width / 2 : innerWidth / 2;
      p.y = bounds && surface && !dialog ? bounds.top + bounds.height / 2 : innerHeight / 2;
    }
    if (dx || dy || nudge || row) { positioned = aiming = true; level = 0; }
    const mx = dx * elapsed * 830, my = dy * elapsed * 830;
    // The Windows title bar lives outside the DOM. Once a press starts
    // there, keep it in the same window until release or cancellation.
    const title = caption && !blocked && !start && !crop && !pointer.dragging && !recording;
    if (captionHeld && !title) { leaveCaption(); return; }
    const band = 26;
    if (!captionHeld) {
      p.x = clamp(p.x + mx, 1, innerWidth - 2);
      p.y = clamp(p.y + my, title ? -band : 1, innerHeight - 2);
    }
    if (title && p.y < 0) {
      if (!inCaption) pointer.hide();
      inCaption = true;
      const phase = captionHeld ? input.buttons[0] ? 'drag' : 'up' : select ? 'down' : 'move';
      captionHeld = phase === 'down' || phase === 'drag';
      if (phase !== 'drag' || mx || my) caption(phase, clamp(p.x / innerWidth, 0, 1), -p.y / band, mx, my);
      return;
    }
    leaveCaption();
    const node = document.elementFromPoint(p.x, p.y);
    const layer = popover ?? dialog ?? null;
    if (pointer.dragging) {
      pointer.move(node);
      pointer.draw(layer);
      if (pointer.cropping && select) pointer.release();
      return;
    }
    const book = !!(frame && surface && node === view);
    const box = book ? view!.getBoundingClientRect() : null;
    const ox = box ? box.left + view!.clientLeft : 0, oy = box ? box.top + view!.clientTop : 0;
    const scope = book ? surface! : document.body;
    const target = book ? frame!.elementFromPoint(p.x - ox, p.y - oy) : node;
    if (select && aiming && !start && !crop && target && (!blocked || blocked.contains(target)) &&
        pointer.grabBar(target, { x: p.x - ox, y: p.y - oy })) return;
    const control = target?.closest('button, input, textarea, select, summary, a, [role=button], .annotation-resize-handle');
    let hit = !crop && !control && target ? glyphAt(scope, p.x - ox, p.y - oy, true) : undefined;
    if (hit && (!target || !hit.page.contains(target) && !target.contains(hit.page))) hit = undefined;
    if (hit && (nudge || row)) {
      const at = hit.range.getBoundingClientRect();
      const next = nudge ? adjacentGlyph(hit, nudge) :
        glyphAt(scope, p.x - ox, at.top + at.height / 2 + row * (parseFloat(getComputedStyle(hit.range.startContainer.parentElement!).lineHeight) || at.height * 1.4));
      if (next && next.page === hit.page) {
        const rect = next.range.getBoundingClientRect();
        const nx = ox + rect.left + rect.width / 2, ny = oy + rect.top + rect.height / 2;
        if (nx > 0 && nx < innerWidth && ny > 0 && ny < innerHeight) { p.x = nx; p.y = ny; hit = next; }
      }
    }
    if (dx || dy) pointer.move(node);
    pointer.draw(layer, hit?.range.getBoundingClientRect(), ox, oy);
    if (blocked && (!node || !blocked.contains(node))) return;
    const selection = hit && readerSelections.get(hit.page);
    if (!selection || !hit || blocked || (reader?.disabled && surface?.contains(hit.page))) {
      if (select && aiming && node && !start) {
        // A painted highlight can include gaps in a formula where the text
        // layer has no caret. Use its real hit test before synthesizing a click.
        const owner = !blocked && !control && !crop && selectionOwner(target);
        if (owner && reader?.disabled && surface?.contains(owner)) return;
        if (owner && readerSelections.get(owner)?.openAt(p.x - ox, p.y - oy)) { hide(); return; }
        if (book && control) (control as HTMLElement).click();
        else if (!book && !node.closest('.document-text-layer')) pointer.press(node);
      }
      return;
    }
    if (start && start.page !== hit.page) {
      // Never join two replies. An explicit press in a different reply
      // starts again there, instead of leaving the first range stuck.
      if (!select || !hit.page.closest('.chat-viewport') || !start.page.closest('.chat-viewport')) return;
      clearSelection();
    }
    const confirm = !!start && (select || voice);
    if (!start && (select || voice)) {
      const rect = hit.range.getBoundingClientRect();
      if (select && selection.openAt(rect.left + rect.width / 2, rect.top + rect.height / 2)) { hide(); return; }
      start = hit;
    }
    if (!start && (!input.translate || !aiming)) return;
    const range = start ? betweenGlyphs(start, hit) : hit.range;
    if (!range) { clearSelection(); return; }
    if (turn) level = clamp(level + turn, 0, 3);
    const docSelection = hit.page.ownerDocument.getSelection();
    if (!docSelection) return;
    if (turn || !preview || !level && (range.compareBoundaryPoints(Range.START_TO_START, preview) ||
      range.compareBoundaryPoints(Range.END_TO_END, preview))) {
      preview = expandPassage(hit.page, range, start ? level : 1);
      docSelection.removeAllRanges();
      docSelection.addRange(preview);
    }
    if (!preview || !docSelection.rangeCount || docSelection.getRangeAt(0) !== preview) return;
    if (input.translate) {
      if (selection.translate) selection.translate(preview);
      else hit.page.closest(scrollArea)?.dispatchEvent(new Event('learn:translate-selection'));
      hide();
    } else if (confirm) {
      if (selection.ask(preview) && voice) dictation = { from: card, until: time + 900 };
      hide();
    }
  }

  window.addEventListener('gamepadconnected', refresh);
  window.addEventListener('gamepaddisconnected', refresh);
  window.addEventListener('focus', resume);
  window.addEventListener('blur', refresh);
  document.addEventListener('visibilitychange', refresh);
  document.addEventListener('focusin', markButton);
  document.addEventListener('focusout', clearButtonMark);
  listen(document, true);
  resume();
  return () => {
    pause();
    listen(document, false);
    if (frameDoc) {
      listen(frameDoc, false);
      frameDoc.defaultView?.removeEventListener('focus', resume);
    }
    document.removeEventListener('focusin', markButton);
    document.removeEventListener('focusout', clearButtonMark);
    clearButtonMark();
    pointer.dispose();
    window.removeEventListener('gamepadconnected', refresh);
    window.removeEventListener('gamepaddisconnected', refresh);
    window.removeEventListener('focus', resume);
    window.removeEventListener('blur', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
