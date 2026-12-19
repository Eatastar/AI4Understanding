import assert from 'node:assert/strict';
import test from 'node:test';
import { gamepadInput, readerPad, stickSpeed } from '../src/adapters/gamepad';
import { scrollSurface, visiblePanTarget } from '../src/components/gamepad-pointer';

function standardPad() {
  return { index: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
}

function bluetoothXbox(): Parameters<typeof readerPad>[0] & { axes: number[]; buttons: { pressed: boolean }[] } {
  return {
    id: 'Xbox Wireless Controller (Vendor: 045e Product: 0b13)', index: 0, connected: true, mapping: '',
    axes: [0, 0, 0, -1, -1, 0, 0, 0, 0, 1227133568],
    buttons: Array.from({ length: 15 }, () => ({ pressed: false })),
  };
}

test('WebView2 Bluetooth Xbox HID: both sticks work while resting triggers and POV stay neutral', () => {
  const pad = bluetoothXbox(), read = gamepadInput();
  const frame = (t: number) => read(readerPad(pad)!, t)!;
  frame(0);
  const idle = frame(16);
  assert.equal(idle.vertical, 0);
  assert.equal(idle.dx, 0);
  assert.equal(idle.dy, 0);
  assert.equal(idle.nudge, 0);
  pad.axes[0] = 1;
  pad.axes[1] = -.6;
  const move = frame(32);
  assert.equal(move.vertical, 0);
  assert.equal(move.dx, 1);
  assert.equal(move.dy, stickSpeed(-.6));
  pad.axes[0] = pad.axes[1] = 0;
  pad.axes[2] = 1;
  pad.axes[5] = -1;
  const scroll = frame(40);
  assert.equal(scroll.horizontal, 1);
  assert.equal(scroll.vertical, -1);
  assert.equal(scroll.dx, 0);
  assert.equal(scroll.dy, 0);
  pad.axes[9] = -3 / 7;
  assert.equal(frame(48).nudge, 1);
  pad.axes[9] = 5 / 7;
  assert.equal(frame(64).nudge, -1);
  pad.axes[9] = 0;
  assert.equal(frame(80).nudge, 0);
});

test('raw Sony and Switch Pro map horizontal scroll to the right stick alone', () => {
  for (const [id, buttons, rx] of [['054c 0ce6', 15, 2], ['057e 2009', 16, 3]] as const) {
    const pad = { ...bluetoothXbox(), id, buttons: Array.from({ length: buttons }, () => ({ pressed: false })) };
    pad.axes.fill(0);
    pad.axes[rx] = -1;
    const read = gamepadInput();
    read(readerPad(pad)!, 0);
    const frame = read(readerPad(pad)!, 16)!;
    assert.deepEqual([frame.horizontal, frame.vertical, frame.dx, frame.dy], [-1, 0, 0, 0]);
  }
});

function box(parentElement: Element | null, width: number, height: number, top = 0) {
  return {
    parentElement, clientWidth: 100, clientHeight: 100, scrollWidth: width, scrollHeight: height,
    ownerDocument: { defaultView: { getComputedStyle: () => ({ overflowX: 'auto', overflowY: 'auto' }) } },
    getBoundingClientRect: () => ({ top, bottom: top + 100, left: 0, right: 100 }),
    contains(node: Element | null) {
      for (let item = node; item; item = item.parentElement) if (item === this) return true;
      return false;
    },
  } as unknown as Element;
}

test('an equation at the end of its range keeps horizontal input while the answer owns vertical input', () => {
  const pdf = box(null, 900, 1200), card = box(pdf, 100, 430), math = box(card, 650, 100);
  const symbol = box(math, 40, 40);
  math.scrollLeft = 550;
  assert.equal(scrollSurface(symbol, card, 'x'), math);
  assert.equal(scrollSurface(symbol, card), card);
  assert.equal(scrollSurface(card, card, 'x'), undefined);
  assert.equal(scrollSurface(pdf, card, 'x'), undefined);
});

test('unaimed panning prefers central visible content and skips covered or offscreen strips', () => {
  const area = box(null, 100, 700);
  const far = box(area, 500, 100, -84), hidden = box(area, 600, 100), near = box(area, 400, 100, 36);
  const offscreen = box(area, 600, 100, 120);
  Object.assign(area, { querySelectorAll: () => [far, hidden, near, offscreen] });
  Object.assign(area.ownerDocument, { elementFromPoint: (_: number, y: number) => y < 16 ? far : y > 55 ? near : area });
  assert.equal(visiblePanTarget(area), near);
  Object.assign(area.ownerDocument, { elementFromPoint: () => offscreen });
  assert.equal(visiblePanTarget(area), undefined);
});

test('up and down choose one overlapping annotation per press on both layouts', () => {
  const pad = bluetoothXbox(), read = gamepadInput();
  read(readerPad(pad)!, 0);
  for (const [value, row] of [[-1, -1], [1 / 7, 1], [1227133568, 0], [0, 0]]) {
    pad.axes[9] = value;
    const event = read(readerPad(pad)!, 20)!;
    assert.equal(event.row, row);
    assert.equal(event.nudge, 0);
    assert.equal(read(readerPad(pad)!, 500)!.row, 0);
  }
  const standard = standardPad();
  read(standard, 550);
  standard.buttons[13].pressed = true;
  assert.equal(read(standard, 570)!.row, 1);
  standard.buttons[13].pressed = false;
  standard.buttons[12].pressed = true;
  assert.equal(read(standard, 590)!.row, -1);
});

test('raw Xbox A, B, X, Y, LB, RB and Menu are separate, edge-triggered actions', () => {
  const pad = bluetoothXbox(), read = gamepadInput();
  let t = 0;
  const frame = () => read(readerPad(pad)!, t += 16)!;
  frame();
  for (const index of [0, 1, 2, 3, 4, 6, 7, 9, 10, 11, 12]) {
    pad.buttons[index].pressed = true;
    const hit = frame();
    assert.equal(hit.select, index === 0);
    assert.equal(hit.back, index === 1);
    assert.equal(hit.voice, index === 3);
    assert.equal(hit.remove, index === 4);
    assert.equal(hit.turn, index === 6 ? -1 : index === 7 ? 1 : 0);
    assert.equal(hit.send, index === 11);
    const held = frame();
    assert(!held.select && !held.voice && !held.send && !held.turn && !held.remove);
    pad.buttons[index].pressed = false;
    frame();
  }
});

test('standard pads pass through, a mapping change disarms held buttons, unrelated devices stay ignored', () => {
  const standard = { ...standardPad(), id: 'USB', connected: true, mapping: 'standard' as const };
  assert.equal(readerPad(standard), standard);
  const pad = bluetoothXbox(), read = gamepadInput();
  assert.equal(readerPad({ ...pad, connected: false }), undefined);
  assert.equal(readerPad({ ...pad, id: 'USB joystick' }), undefined);
  assert.equal(readerPad({ ...pad, axes: [0, 0, 1, 1] }), undefined);
  assert(readerPad({ ...pad, id: 'Controller (Vendor: 045e Product: 0b13)' }));
  read(standard, 1);
  pad.buttons[11].pressed = true;
  assert.equal(read(readerPad(pad)!, 10), undefined);
  assert.equal(read(readerPad(pad)!, 20)!.send, false);
});

test('stick drift stays still and a small movement supports fine control', () => {
  for (const value of [NaN, Infinity, 0, .15, -.18]) assert.equal(stickSpeed(value), 0);
  assert.equal(stickSpeed(1.1), 1);
  assert.equal(stickSpeed(-1), -1);
  assert.equal(stickSpeed(-.6), -stickSpeed(.6));
  assert(stickSpeed(.25) > 0 && stickSpeed(.25) < .05);
  const read = gamepadInput(), pad = standardPad();
  read(pad, 0);
  pad.axes = [1, -.7, 0, -.4];
  const frame = read(pad, 5000)!;
  assert.equal(frame.elapsed, .04);
  assert.equal(frame.vertical, stickSpeed(-.4));
  assert.equal(frame.dx, 1);
  assert.equal(frame.dy, stickSpeed(-.7));
});

test('holding A, X, Y or Menu through focus and reconnects never sends or deletes', () => {
  const pad = standardPad(), read = gamepadInput();
  for (const index of [0, 2, 3, 9]) pad.buttons[index].pressed = true;
  assert.equal(read(pad, 1), undefined);
  const held = read(pad, 16)!;
  assert(!held.select && !held.voice && !held.remove && !held.send);
  for (const button of pad.buttons) button.pressed = false;
  read(pad, 32);
  pad.buttons[0].pressed = true;
  const select = read(pad, 48)!;
  assert(select.select && !select.voice && !select.send);
  pad.buttons[2].pressed = true;
  const voice = read(pad, 64)!;
  assert(!voice.select && voice.voice && !voice.send);
  pad.buttons[9].pressed = true;
  const send = read(pad, 80)!;
  assert(!send.voice && send.send);
  assert.equal(read(pad, 500)!.send, false);
  pad.buttons[3].pressed = true;
  assert.equal(read(pad, 510)!.remove, true);
  assert.equal(read(pad, 545)!.remove, false);
  pad.index++;
  assert.equal(read(pad, 560), undefined);
  const reconnected = read(pad, 580)!;
  assert(!reconnected.send && !reconnected.remove && !reconnected.select);
});

test('only D-pad fine adjustment repeats, and releasing it stops the repeat', () => {
  const pad = standardPad(), read = gamepadInput();
  read(pad, 0);
  pad.buttons[5].pressed = pad.buttons[15].pressed = true;
  const first = read(pad, 10)!;
  assert.equal(first.nudge, 1);
  assert.equal(first.turn, 1);
  assert.equal(read(pad, 100)!.nudge, 0);
  const again = read(pad, 400)!;
  assert.equal(again.nudge, 1);
  assert.equal(again.turn, 0);
  pad.buttons[15].pressed = false;
  assert.equal(read(pad, 500)!.nudge, 0);
  pad.buttons[14].pressed = true;
  assert.equal(read(pad, 540)!.nudge, -1);
});
