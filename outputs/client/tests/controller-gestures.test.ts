import assert from 'node:assert/strict';
import test from 'node:test';
import { controllerGestures, padFamily, readerPad } from '../src/adapters/gamepad';

function device(id = 'Xbox', mapping: GamepadMappingType = 'standard', count = 17) {
  return { id, index: 0, mapping, connected: true, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: count }, () => ({ pressed: false })) };
}

test('standard controllers keep physical face positions, including Nintendo B and A', () => {
  for (const [id, family] of [
    ['Xbox Wireless Controller', 'xbox'], ['Wireless Controller (Vendor: 054c Product: 09cc)', 'playstation'],
    ['DualSense', 'playstation'], ['Pro Controller (Vendor: 057e Product: 2009)', 'switch'], ['Joy-Con L+R', 'switch'],
  ]) {
    const gamepad = device(id);
    assert.equal(padFamily(id), family);
    assert.equal(readerPad(gamepad), gamepad);
    const poll = controllerGestures();
    poll(gamepad, 0);
    gamepad.buttons[0].pressed = true;
    assert.equal(poll(gamepad, 16)?.select, true);
    assert.equal(poll(gamepad, 32)?.select, false);
  }
});

test('WebView2 raw DualShock 4 and DualSense remap once, no guesses on other devices', () => {
  for (const [pid, count] of [['05c4', 14], ['09cc', 14], ['0ce6', 15], ['0df2', 15]] as const) {
    const pad = device('Wireless Controller (Vendor: 054c Product: ' + pid + ')', '', count);
    pad.axes = [0, .4, .8, -1, -1, -.6, 0, 0, 0, 9];
    const normalized = () => readerPad(pad)!;
    assert.deepEqual(normalized().axes, [0, .4, .8, -.6]);
    for (const [raw, mapped] of [[1, 0], [2, 1], [0, 2], [3, 3], [4, 4], [5, 5], [9, 9], [10, 10], [11, 11]]) {
      pad.buttons[raw].pressed = true;
      assert.deepEqual(normalized().buttons.flatMap((b, i) => b.pressed ? [i] : []), [mapped]);
      pad.buttons[raw].pressed = false;
    }
    pad.axes[3] = 1;
    assert(normalized().buttons[6].pressed && !normalized().buttons[7].pressed);
    pad.axes[3] = -1;
    pad.axes[4] = 1;
    assert(!normalized().buttons[6].pressed && normalized().buttons[7].pressed);
    assert.equal(readerPad({ ...pad, id: 'unknown' }), undefined);
  }
});

test('Switch Pro simple report has digital triggers, paired sticks and physical B/A/Y/X', () => {
  const pad = device('Pro Controller (Vendor: 057e Product: 2009)', '', 16);
  pad.axes = [.3, -.8, 0, .6, -.4, 0, 0, 0, 0, 9];
  assert.deepEqual(readerPad(pad)?.axes, [.3, -.8, .6, -.4]);
  for (let key = 0; key < 12; key++) {
    pad.buttons[key].pressed = true;
    assert.deepEqual(readerPad(pad)!.buttons.flatMap((b, i) => b.pressed ? [i] : []), [key]);
    pad.buttons[key].pressed = false;
  }
  assert(!readerPad({ ...pad, id: 'Joy-Con (L) (Vendor: 057e Product: 2006)' }));
});

test('Y chords suppress delete, page turn, translate and capture regardless of release order', () => {
  for (const command of [4,5,6,7,12,13,14,15]) for (const releaseYFirst of [false, true]) {
    const pad = device(), poll = controllerGestures();
    poll(pad, 0);
    pad.buttons[3].pressed = true;
    assert(!poll(pad, 100)!.remove);
    pad.buttons[command].pressed = true;
    const hit = poll(pad, 160)!;
    assert.equal(hit.combo, command);
    assert(!hit.remove && !hit.turn && !hit.translate && !hit.capture);
    assert.equal(poll(pad, 800)?.combo, undefined);
    pad.buttons[releaseYFirst ? 3 : command].pressed = false;
    const up = poll(pad, 900)!;
    pad.buttons[releaseYFirst ? command : 3].pressed = false;
    const last = poll(pad, 990)!;
    for (const e of [up, last]) assert(!e.remove && !e.turn && !e.translate && !e.capture && !e.browse);
  }
});

test('Y release is independent of held modifier. Reconnect never arms a destructive action', () => {
  const pad = device(), poll = controllerGestures();
  pad.buttons[3].pressed = true;
  poll(pad, 0);
  pad.buttons[3].pressed = false;
  assert(!poll(pad, 30)!.remove);
  pad.buttons[3].pressed = true;
  assert(poll(pad, 110)!.modifier);
  pad.buttons[3].pressed = false;
  const release = poll(pad, 290)!;
  assert(release.remove && !release.modifier);
  assert(!poll(pad, 420)!.remove);
});

test('L3 and R3 taps and holds are mutually exclusive, auto acceleration brakes on release', () => {
  const pad = device(), poll = controllerGestures();
  poll(pad, 0);
  pad.buttons[10].pressed = true;
  poll(pad, 80);
  assert(poll(pad, 510)?.peek);
  pad.buttons[10].pressed = false;
  const release = poll(pad, 610)!;
  assert(!release.peek && !release.star);
  pad.buttons[11].pressed = true;
  poll(pad, 700);
  pad.buttons[11].pressed = false;
  const tap = poll(pad, 800)!;
  assert(tap.latest && !tap.restore);
  pad.axes[1] = 1;
  poll(pad, 900);
  assert.equal(poll(pad, 1850)?.boost, 0);
  assert.equal(poll(pad, 2990)?.boost, 1);
  pad.axes[1] = -.95;
  assert.equal(Math.abs(poll(pad, 3090)!.boost), 0);
  pad.axes[1] = 0;
  assert.equal(poll(pad, 4000)?.boost, 0);
});
