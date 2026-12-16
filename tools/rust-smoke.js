// Inserted into a temporary copy of the app on CI, never into the release archive.
(async () => {
  let stage = 0;
  const report = n => window.webkit.messageHandlers.ai4u.postMessage(JSON.stringify({ cmd: 'testStage', stage: (stage = n) }));
  const trace = text => window.webkit.messageHandlers.ai4u.postMessage(JSON.stringify({
    cmd: 'testNote', text: String(text).slice(0,220)
  }));
  addEventListener('error', e => trace(e.message || 'resource-error'));
  addEventListener('unhandledrejection', e => trace(e.reason));
  let lastToast = '';
  const observer = new MutationObserver(() => {
    const text = document.querySelector('.toast, .document-reader-empty')?.textContent;
    if (text && text !== lastToast) trace(lastToast = text);
  });
  observer.observe(document.documentElement, {childList:true,subtree:true});
  const wait = async fn => {
    for (let i = 0; i < 160; i++) {
      const value = fn();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('timeout');
  };
  try {
    // Log feature support without capturing any document or display content.
    if (typeof Map.prototype.getOrInsertComputed !== 'function') report(101);
    if (typeof Promise.try !== 'function') report(102);
    if (typeof Math.sumPrecise !== 'function') report(103);
    report(1);
    const input = await wait(() => document.querySelector('input[type=file][accept*=".pdf"]'));
    if (!(await fetch('/api/health')).ok || !document.querySelector('#root button')) throw Error('mount');
    report(2);
    const bridge = window.learnSomething;
    const sample = await (await fetch('/sample.pdf')).arrayBuffer();
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256',sample))].map(v=>v.toString(16).padStart(2,'0')).join('');
    const file = new File([sample], 'sample.pdf', { type:'application/pdf' });
    if (await bridge.localFiles.bind(new File([sample],'other.pdf'),hash)) throw Error('unauthorized');
    report(3);
    const token = await bridge.localFiles.bind(file,hash);
    if (!token) throw Error('key store');
    const linked = await bridge.localFiles.read({token, hash, size:file.size});
    if (linked.bytes?.length !== file.size || linked.issue) throw Error('linked file');
    report(4);
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    if (!input.files[0] || (await input.files[0].arrayBuffer()).byteLength !== sample.byteLength)
      throw Error('WebKit file transfer');
    input.dispatchEvent(new Event('change',{bubbles:true}));
    report(5);
    await wait(() => document.querySelector('.document-text-layer')?.textContent.includes('Reader smoke') &&
        document.querySelector('.document-page-stage canvas')?.width > 10);
    report(6);
    const draft = {title:'Native reader', body:{type:'doc',content:[{type:'paragraph',content:[
      {type:'text',text:'Test formula '},{type:'inlineMath',attrs:{latex:'x^2'}}]}]},domains:[]};
    const saved = await bridge.wiki.save({expectedRevision:0,draft});
    if (!saved.page?.id || !JSON.stringify(await bridge.wiki.list()).includes('Native reader')) throw Error('wiki');
    report(7);
    await bridge.backups.list();
    report(8);
    // This script runs only in the unpacked test copy. Check what the host
    // actually exposes before exercising the app with simulated input.
    if (typeof navigator.getGamepads === 'function') {
      const pad = { connected: true, id: 'Xbox', index: 0, mapping: 'standard',
        axes: [0, 0, 0, 0], buttons: Array.from({length: 17}, () => ({pressed: false})) };
      const nativePad = window.__ai4uPad;
      const publish = () => nativePad?.(pad.connected ? 1 : 0,
        pad.buttons.reduce((bits, b, i) => bits | (Number(b.pressed) << i), 0),
        ...pad.axes.map(v => v * 256));
      if (!nativePad) Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pad.connected ? [pad] : [] });
      // Isolated virtual displays can lack a window manager.
      if (!document.hasFocus()) Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true });
      if (nativePad) publish();
      else window.dispatchEvent(new Event('gamepadconnected'));
      await new Promise(resolve => setTimeout(resolve, 350));
      pad.axes[0] = .5;
      publish();
      await wait(() => document.querySelector('.reader-gamepad-cursor:not([hidden])'));
      pad.axes[0] = 0;
      pad.buttons[9].pressed = true;
      publish();
      await wait(() => document.querySelector('.gamepad-guide[open][data-family=xbox]'));
      pad.buttons[9].pressed = false;
      pad.buttons[1].pressed = true;
      publish();
      await wait(() => !document.querySelector('.gamepad-guide[open]'));
      pad.connected = false;
      if (nativePad) {
        publish();
        if (navigator.getGamepads().length) throw Error('Controller did not disconnect');
        nativePad(2, 0, 0, 0, 0, 0);
        if (navigator.getGamepads()[0]?.id !== 'PlayStation') throw Error('Controller did not reconnect');
        publish();
        trace('Linux SDL bridge passed, simulated cursor, guide and reconnect');
      } else {
        window.dispatchEvent(new Event('gamepaddisconnected'));
        trace('Gamepad API available, simulated cursor and guide passed');
      }
    } else {
      throw Error('Gamepad API unavailable in this WebKit host');
    }
    await new Promise(resolve => setTimeout(resolve, 900));
    report(9);
  } catch (error) {
    trace(error);
    if (stage === 5) {
      try {
        const lib = await import('__PDF_LIBRARY__');
        lib.GlobalWorkerOptions.workerSrc = '__PDF_WORKER__';
        const task = lib.getDocument({data:new Uint8Array(await (await fetch('/sample.pdf')).arrayBuffer()),
          useWasm:false, isEvalSupported:false, useSystemFonts:true});
        const doc = await task.promise;
        const page = await doc.getPage(1);
        const text = await page.getTextContent();
        trace('Direct PDF text runs ' + text.items.length);
        await task.destroy();
      } catch (failure) { trace(failure); trace(failure.stack); }
    }
    if (stage === 5 && document.querySelector('.document-page-stage')) report(51);
    else if (stage === 5 && document.querySelector('.file-open-progress')) report(52);
    report(-Math.max(1,stage));
  }
})();
