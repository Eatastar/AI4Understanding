type Pad = Pick<Gamepad, 'index' | 'axes'> & { buttons: readonly Pick<GamepadButton, 'pressed'>[] };
type BrowserPad = Pad & Pick<Gamepad, 'id' | 'mapping' | 'connected'>;

export type PadFamily = 'xbox' | 'playstation' | 'switch';

export function padFamily(id = ''): PadFamily {
  if (/054c\b|dualshock|dualsense|playstation|sony\b/i.test(id)) return 'playstation';
  if (/057e\b|nintendo|joy.con|switch|pro controller/i.test(id)) return 'switch';
  return 'xbox';
}

// Standard mappings already use physical positions, including Nintendo's B/A.
// Only apply a second mapping to known raw HID layouts exposed by WebView2.
export function readerPad(pad: BrowserPad): Pad | undefined {
  if (!pad.connected) return;
  if (pad.mapping === 'standard') return pad;
  const { axes, buttons, id } = pad;
  if (pad.mapping !== '' || axes.length !== 10) return;
  const xbox = buttons.length === 15 && /\bxbox\b|045e\b.*\b0b13\b/i.test(id);
  const sony = [14, 15].includes(buttons.length) && /054c\b.*\b(05c4|09cc|0ba0|0ce6|0df2)\b/i.test(id);
  // Switch Pro Bluetooth simple report (0x3f) exposes X/Y/Rx/Ry,
  // a POV and digital ZL/ZR. Single Joy-Con reports are not equivalent.
  const pro = buttons.length === 16 && /057e\b.*\b2009\b/i.test(id);
  if (!xbox && !sony && !pro) return;
  // POV runs clockwise from -1 to 1, neutral can be far outside that range.
  const hat = axes[9];
  const sector = hat >= -1 && hat <= 1 && hat !== 0 ? Math.round((hat + 1) * 3.5) : -1;
  const trigger = (axis: number) => ({ pressed: axes[axis] > .12 });
  const face = xbox ? [0, 1, 3, 4, 6, 7] : sony ? [1, 2, 0, 3, 4, 5] : [0, 1, 2, 3, 4, 5];
  const sticks = xbox ? [10, 11, 13, 14] : [8, 9, 10, 11];
  return {
    index: -1 - pad.index,
    axes: [axes[0], axes[1], axes[pro ? 3 : 2], axes[pro ? 4 : 5]],
    buttons: [
      ...face.map(i => buttons[i]), pro ? buttons[6] : trigger(3), pro ? buttons[7] : trigger(4),
      ...sticks.map(i => buttons[i]),
      { pressed: sector === 0 || sector === 1 || sector === 7 }, { pressed: sector >= 3 && sector <= 5 },
      { pressed: sector >= 5 && sector <= 7 }, { pressed: sector >= 1 && sector <= 3 },
    ],
  };
}

export function currentPadFamily(): PadFamily {
  try {
    const device = Array.from(navigator.getGamepads()).find(item => item && readerPad(item));
    return padFamily(device?.id);
  } catch { return 'xbox'; }
}

export function connectedPad(): Pad | undefined {
  try {
    for (const device of navigator.getGamepads()) {
      const pad = device && readerPad(device);
      if (pad) return pad;
    }
  } catch { /* Gamepad access can be disabled in a WebView. */ }
}

export function stickSpeed(value = 0) {
  const amplitude = Math.abs(value);
  if (!Number.isFinite(amplitude) || amplitude <= .18) return 0;
  if (amplitude >= 1) return Math.sign(value);
  return Math.sign(value) * Math.pow((amplitude - .18) / (1 - .18), 1.65);
}

// Keep a snapshot of button values. Browsers can reuse the same Gamepad object.
// On connect or focus, held buttons must be released before they can act.
export function gamepadInput() {
  let padIndex: number | undefined;
  let previous: boolean[] = [], repeatAt = 0, lastTime = 0;
  return (pad: Pad, now: number) => {
    const before = previous;
    previous = pad.buttons.map(button => button.pressed);
    const snapshot = previous;
    const elapsed = Math.max(0, Math.min(40, now - lastTime)) / 1000;
    lastTime = now;
    if (padIndex !== pad.index) {
      padIndex = pad.index;
      repeatAt = 0;
      return;
    }
    const pressed = (index: number) => snapshot[index] && !before[index];
    const direction = Number(!!previous[15]) - Number(!!previous[14]);
    let nudge = 0;
    if (!direction) repeatAt = 0;
    else if (pressed(14) || pressed(15) || (repeatAt && now >= repeatAt)) {
      nudge = direction;
      repeatAt = now + (repeatAt ? 90 : 380);
    }
    // Both standard and Bluetooth layouts have already been normalized to LX, LY, RX, RY.
    const vertical = stickSpeed(pad.axes[3]), dx = stickSpeed(pad.axes[0]), dy = stickSpeed(pad.axes[1]);
    const select = pressed(0), back = pressed(1), voice = pressed(2), remove = pressed(3), send = pressed(9);
    const turn = pressed(4) ? -1 : pressed(5) ? 1 : 0;
    const row = pressed(12) ? -1 : pressed(13) ? 1 : 0;
    return { vertical, horizontal: stickSpeed(pad.axes[2]), dx, dy, select, back, voice, remove, send, turn, nudge, row, elapsed,
      buttons: previous, pressed, released: (i: number) => !!before[i] && !snapshot[i] };
  };
}

// Resolve taps on release. A shoulder or Y chord must never leak a page
// turn or a deletion, even if the user releases the modifier first.
export function controllerGestures() {
  const read = gamepadInput();
  const held = new Map<number, number>();
  let fastStart = 0, direction = 0, chord = false;
  const modifiers = [4, 5, 6, 7, 12, 13, 14, 15];
  return (pad: Pad, now: number) => {
    const input = read(pad, now);
    if (!input) { held.clear(); direction = 0; chord = false; return; }
    const { pressed, released, buttons } = input;
    for (const key of [3, 4, 5, 6, 7, 10, 11]) if (pressed(key)) held.set(key, now);
    const duration = (i: number) => now - (held.get(i) ?? now);
    const ended = (i: number) => held.has(i) && released(i);
    const modifier = held.has(3);
    if (pressed(3)) chord = false;
    const combo = modifier ? modifiers.find(i => pressed(i) || (pressed(3) && buttons[i])) : undefined;
    if (combo !== undefined) chord = true;
    if (modifier) for (const i of modifiers) held.delete(i);
    const peek = (i: number) => held.has(i) && !!buttons[i] && duration(i) >= 420;
    const turn = ended(4) ? -1 : ended(5) ? 1 : 0;
    const browse = peek(4) ? -1 : peek(5) ? 1 : 0;
    const full = Math.abs(input.dy) > .85 && Math.abs(input.dx) < .24 ? Math.sign(input.dy) : 0;
    if (direction !== full || modifier || buttons[0]) { fastStart = now; direction = full; }
    const boost = direction * Math.min(1, Math.max(0, (now - fastStart - 1150) / 850));
    const actions = {
      ...input, combo, modifier: modifier && !!buttons[3], boost, turn, browse,
      remove: ended(3) && !chord, peek: peek(10), star: ended(10) && duration(10) < 420,
      latest: ended(11) && duration(11) < 420, restore: ended(11) && duration(11) >= 420,
      translate: !modifier && pressed(6), temporary: ended(6) && duration(6) >= 420,
      capture: !modifier && pressed(7),
    };
    for (const key of held.keys()) if (released(key)) held.delete(key);
    return actions;
  };
}
