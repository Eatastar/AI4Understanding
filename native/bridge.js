// Desktop renderer adapter. The Rust service authenticates every request.
(() => {
  async function call(name,value) {
    const r=await fetch('/__local/store/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value??null)});
    if(!r.ok) throw new Error((await r.json().catch(()=>({}))).error || '本机阅读服务不可用，请重新打开阅读器。');
    return name==='backups.read'?r.text():r.json();
  }
  const group=(prefix,names)=>Object.fromEntries(names.map(n=>[n,v=>call(prefix+'.'+n,v)]));
  const wiki=group('wiki',['list','listTrash','trash','recoverTrash','purgeTrash','save','history','revision','restore','exportHistory','snapshotWithCards']);
  wiki.importHistory=(pages,cards,validateOnly)=>call('wiki.importHistory',{pages,cards,validateOnly});
  const backups=group('backups',['list','read','write','baseline','remove','begin','finish','abort','upgradeNeeded','reuse','reference']);
  backups.append=({id,index,bytes})=>{
    let s=''; for(let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return call('backups.append',{id,index,data:btoa(s)});
  };

// Only the authenticated top-level reader receives the native capability.
// File names are hints. The native file picker supplies the actual paths.
function webKitHost() {
  // PDF.js 6 iterates text streams with for-await, even in its compatibility
  // build. Older WKWebView releases support getReader but lack async iteration.
  if (typeof ReadableStream.prototype[Symbol.asyncIterator] !== 'function') {
    Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, {
      configurable: true, writable: true,
      async *value() {
        const reader = this.getReader();
        let complete = false;
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) { complete = true; return; }
            yield value;
          }
        } finally {
          try { if (!complete) await reader.cancel().catch(() => {}); }
          finally { reader.releaseLock(); }
        }
      },
    });
  }
  const channel = window.webkit.messageHandlers.ai4u;
  const send = message => channel.postMessage(JSON.stringify({ ...message, proof: '__AI4U_PROOF__' }));
  return {
    postMessage: send,
    postMessageWithAdditionalObjects(message, files) { send({ ...message, name: files[0].name }); },
    addEventListener(_, handler) {
      Object.defineProperty(window, '__ai4uReply', { value(data) { handler({ data }); } });
    },
  };
}
const host = window.chrome?.webview || webKitHost();
const pending = new Map();
let nextId = 0;
let capturing = false;
async function captureEbookSelection({ x, y, width, height }) {
  const frame = document.querySelector('iframe.ebook-frame');
  const bounds = frame?.getBoundingClientRect();
  const invalid = () => new Error('无法截取电子书选区。');
  if (capturing || !bounds || ![x, y, width, height].every(Number.isSafeInteger) ||
      x < Math.max(0, bounds.left) || y < Math.max(0, bounds.top) || width < 12 || height < 12 ||
      x + width > Math.min(innerWidth, bounds.right) || y + height > Math.min(innerHeight, bounds.bottom))
    throw invalid();
  const ratio = devicePixelRatio;
  let scale = Math.min(1, 1800 / Math.max(width, height) / Math.max(1, ratio),
    Math.sqrt(2_000_000 / (width * height)) / Math.max(1, ratio));
  capturing = true;
  try {
    for (let retry = 0; retry < 4; ++retry, scale *= .72) {
      const reply = await new Promise(resolve => {
        const id = ++nextId;
        const timer = setTimeout(() => { pending.delete(id); resolve(null); }, 8000);
        pending.set(id, value => { clearTimeout(timer); pending.delete(id); resolve(value); });
        try { host.postMessage({ cmd: 'capture', id, x, y, width, height, scale }); }
        catch { pending.get(id)(null); }
      });
      // WebView2 can switch to the screen's pixel ratio while capturing. CSS coordinates
      // must stay put. EbookReader separately verifies the chapter and scroll position.
      const after = frame.getBoundingClientRect();
      if (!frame.isConnected || ['x','y','width','height'].some(k => Math.abs(after[k] - bounds[k]) >= .5))
        throw invalid();
      if (reply?.resize) continue;
      if (!reply?.crop) throw invalid();
      const img = new Image();
      img.src = 'data:image/png;base64,' + reply.crop;
      await img.decode();
      // A viewport change or an ignored clip must never attach unrelated screen content.
      const matches = factor => factor > 0 &&
        Math.abs(img.naturalWidth - width * factor * scale) <= 2 &&
        Math.abs(img.naturalHeight - height * factor * scale) <= 2;
      if (!matches(ratio) && !matches(devicePixelRatio)) throw invalid();
      if (img.naturalWidth > 1800 || img.naturalHeight > 1800 ||
          img.naturalWidth * img.naturalHeight > 2_000_000 ||
          reply.crop.length >= 1398104 && atob(reply.crop).length > 1048576) continue;
      return img.src;
    }
    throw invalid();
  } finally { capturing = false; }
}
const localFiles = {
  bind(file, hash) {
    if (!host.postMessageWithAdditionalObjects || !(file instanceof File)) return null;
    return new Promise(resolve => {
      const id = ++nextId;
      const timeout = setTimeout(() => { pending.delete(id); resolve(null); }, 60000);
      pending.set(id, token => { clearTimeout(timeout); pending.delete(id); resolve(token); });
      try {
        host.postMessageWithAdditionalObjects({ cmd: 'bind', id, hash, size: file.size }, [file]);
      } catch { pending.get(id)(null); }
    });
  },
  async read({ token, hash, size }) {
    const r = await fetch('/__local/linked', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, hash, size }),
    });
    if (!r.ok) throw Error('无法读取关联文件。');
    const issue = r.headers.get('X-File-Issue') || undefined;
    const bytes = new Uint8Array(await r.arrayBuffer());
    return { issue, bytes: bytes.length ? bytes : undefined };
  },
};
let beforeClose, cancelClose, attempt = 0;
host.addEventListener('message', async ({ data }) => {
  if (data === 'close') {
    const id = ++attempt;
    try {
      if (!beforeClose) throw Error();
      await beforeClose();
      if (id === attempt) host.postMessage({ cmd: 'saved' });
    } catch {
      if (id === attempt) host.postMessage({ cmd: 'failed' });
    }
  } else if (data === 'cancel') {
    ++attempt;
    cancelClose?.();
  } else if (Number.isSafeInteger(data?.id)) {
    pending.get(data.id)?.('crop' in data ? data : data.voiceTyping ?? data.token);
  }
});
window.learnSomething = {
  wiki, backups, localFiles, captureEbookSelection,
  padCaption: window.chrome?.webview ? (phase, x = 0, y = 0, dx = 0, dy = 0) => {
    host.postMessage({ cmd: 'padCaption', phase, x, y, dx, dy });
  } : undefined,
  voiceTyping: window.chrome?.webview ? (update, online = false, choice) => {
    if (!document.hasFocus() || !document.activeElement?.matches(':is(textarea,input)[data-voice-input]:enabled:not([readonly])')) {
      throw new Error('Dictation requires a focused question field.');
    }
    const id = ++nextId;
    const send = action => host.postMessage({ cmd: 'voiceTyping', id, action, online: online === true && action === 'start', choice: online === true && action === 'start' ? choice : undefined });
    const clear = () => { clearTimeout(timeout); pending.delete(id); };
    const timeout = setTimeout(() => {
      clear();
      try { send('cancel'); } finally { update({ state: 'unavailable' }); }
    }, 90000);
    pending.set(id, result => {
      if (result?.state !== 'listening' && result?.state !== 'processing') clear();
      update(result || { state: 'unavailable' });
    });
    try { send('start'); }
    catch (error) { clear(); throw error; }
    return action => {
      if (!pending.has(id)) return;
      if (action === 'cancel') clear();
      try { send(action); } catch { clear(); update({ state: 'unavailable' }); }
    };
  } : undefined,
  async exportAnnotations(name, markdown, pdf, images = []) {
    // A single local write avoids WebView blocking the second automatic download.
    // Linked documents are verified and read by Rust. Embedded PDF bytes stay binary.
    const header = JSON.stringify({ name, markdown, pdf: !!pdf, link: pdf?.link, images: images.map(image => image.size) });
    const body = new Blob([header, '\n', ...images, ...(pdf?.bytes ? [pdf.bytes] : [])]);
    if (body.size > (150 + 32) * 1024 * 1024) return { tooLarge: true };
    const result = await fetch('/__local/annotations/export', {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
      body,
    });
    if (!result.ok) throw new Error('export');
    return result.json();
  },
  setLocale(locale) { host.postMessage({ cmd: 'locale', locale }); },
  setTheme({paper, scheme}) { host.postMessage({ cmd: 'theme', paper, scheme }); },
  knowledge: group('knowledge', ['list', 'save', 'remove', 'importCards']),
  onPrepareClose(handler, onCancel) {
    beforeClose = handler;
    cancelClose = onCancel;
    host.postMessage({ cmd: 'ready' });
    return () => {
      if (beforeClose === handler) beforeClose = cancelClose = undefined;
    };
  },
};

})();
