// Inserted into a temporary copy of the app on CI, never into the release archive.
(async () => {
  let stage = 0;
  const report = n => window.webkit.messageHandlers.ai4u.postMessage(JSON.stringify({ cmd: 'testStage', stage: (stage = n) }));
  const wait = async fn => {
    for (let i = 0; i < 360; i++) {
      const value = fn();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('timeout');
  };
  try {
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
    await new Promise(resolve => setTimeout(resolve, 900));
    report(9);
  } catch { report(-Math.max(1,stage)); }
})();
