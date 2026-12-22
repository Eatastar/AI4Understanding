import assert from 'node:assert/strict';
import test from 'node:test';
import { watchPasteSelection } from '../src/adapters/paste-ranges';

function page() {
  const inside = {}, margin = {};
  const range = { startContainer: inside, endContainer: inside };
  const selection = { isCollapsed: false, rangeCount: 1, getRangeAt: () => range };
  const events = new Map<string, (event: object) => void>();
  const frames = new Map<number, () => void>();
  let nextId = 0, accepted = 0, gamepad = false;
  const handlers = {
    addEventListener: (type: string, callback: (event: object) => void) => events.set(type, callback),
    removeEventListener: (type: string, callback: (event: object) => void) => {
      assert.equal(callback, events.get(type));
      events.delete(type);
    },
  };
  const root = {
    contains: (node: unknown) => node === inside,
    ownerDocument: {
      ...handlers,
      getSelection: () => selection,
      documentElement: { hasAttribute: () => gamepad },
      defaultView: {
        ...handlers,
        requestAnimationFrame: (fn: () => void) => { frames.set(++nextId, fn); return nextId; },
        cancelAnimationFrame: (id: number) => frames.delete(id),
      },
    },
  };
  const dispose = watchPasteSelection(root as unknown as HTMLElement, () => { accepted++; });
  return {
    selection, range, margin,
    fire(type: string, target = inside, pointerId = 1) { events.get(type)!({ target, pointerId, button: 0 }); },
    frame() { const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn()); return accepted; },
    useGamepad() { gamepad = true; },
    unmount() { dispose!(); assert.equal(events.size, 0); assert.equal(frames.size, 0); },
  };
}

test('pasted text accepts a drag ending in the margin after the correct pointer is released', () => {
  const p = page();
  p.fire('pointerdown');
  p.fire('selectionchange');
  p.fire('pointerup', p.margin, 2);
  assert.equal(p.frame(), 0);
  p.fire('pointerup', p.margin);
  p.fire('selectionchange');
  assert.equal(p.frame(), 1);
  p.unmount();
});

test('delayed selection is rechecked against the live range and the owning page', () => {
  const p = page();
  p.selection.isCollapsed = true;
  p.fire('pointerdown');
  p.fire('pointerup');
  assert.equal(p.frame(), 0);
  p.selection.isCollapsed = false;
  p.fire('selectionchange');
  assert.equal(p.frame(), 1);
  p.fire('selectionchange');
  p.range.endContainer = p.margin;
  assert.equal(p.frame(), 1);
  p.unmount();
});

test('dismissal, gamepad preview and unmount do not resurrect the previous selection', () => {
  const p = page();
  for (const cancel of ['pointercancel', 'blur', 'pointerdown']) {
    p.fire('pointerdown');
    p.fire('pointerup', p.margin);
    p.fire(cancel, p.margin);
    p.fire('selectionchange');
    assert.equal(p.frame(), 0);
  }
  p.fire('pointerdown');
  p.fire('pointerup');
  p.useGamepad();
  assert.equal(p.frame(), 0);
  p.fire('selectionchange');
  p.unmount();
});
