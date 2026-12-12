// Local browser edition. Its disk stores have their own profile. Only a copy
// explicitly prepared before launch is available for initial restore.
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { randomBytes, timingSafeEqual, createHmac } = require('node:crypto');
const hex = () => randomBytes(32).toString('hex');
const mac = (key, text) => createHmac('sha256', key).update(text).digest('hex');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && /^[0-9a-f]{64}$/.test(a) && /^[0-9a-f]{64}$/.test(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const unexpected = () => { throw new Error('此请求无法处理。'); };
function reply(res, code, data, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type.startsWith('application/json') ? JSON.stringify(data ?? null) : data);
  return true;
}
async function jsonBody(req, limit) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '') || Number(req.headers['content-length']) > limit) throw new Error('资料请求格式或大小无效。');
  const chunks = []; let size = 0;
  for await (const part of req) { size += part.length; if (size > limit) throw new Error('资料超过大小限制。'); chunks.push(part); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>AI4Understanding</title><main><h1>AI4Understanding</h1><p id="status">正在打开本机阅读器…</p></main>';
function makeLocalReader({ root, appDir, storeDir, createWikiStore, createKnowledgeStore, createBackupStore, version, key, onReady = () => {} }) {
  const wiki = createWikiStore({directory:join(storeDir,'wiki_store')});
  const cards = createKnowledgeStore({directory:join(storeDir,'kb')});
  const backups = createBackupStore({directory:join(storeDir,'Backups'),version});
  const locations = { seed:join(root,'desktop-copy.json'), pending:join(root,'copy-pending.json'), receipt:join(root,'copy-receipt.json') };
  const allowed = new Map();
  for (const [group, store, names] of [
    ['wiki',wiki,['list','listTrash','trash','recoverTrash','purgeTrash','save','history','revision','restore','exportHistory']],
    ['knowledge',cards,['list','save','remove','importCards']],
    ['backups',backups,['list','read','write','baseline','remove','begin','finish','abort','upgradeNeeded']],
  ]) for (const name of names) allowed.set(group+'.'+name, value => store[name](value));
  allowed.set('wiki.snapshotWithCards', () => wiki.snapshotWithCards(() => cards.list()));
  allowed.set('wiki.importHistory', ({pages,cards:input,validateOnly}) => input === undefined ? wiki.importHistory(pages) : wiki.importWithCards(pages,input,cards,validateOnly === true));
  allowed.set('backups.append', ({id,index,data}) => {
    if (typeof data !== 'string' || data.length > 350000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) unexpected();
    return backups.append({id,index,bytes:Buffer.from(data,'base64')});
  });
  const session = hex(), tickets = new Map();
  function ticket() {
    for (const [t,expiry] of tickets) if (expiry < Date.now()) tickets.delete(t);
    const t = hex(); tickets.set(t,Date.now()+60000); return t;
  }
  async function getPending() {
    try { return JSON.parse(await fs.readFile(locations.pending,'utf8')); }
    catch(e) { if(e.code === 'ENOENT') return null; throw e; }
  }
  async function route(req,res,path,port) {
    const host = '127.0.0.1:'+port, origin = 'http://'+host;
    const deny = () => reply(res,403,{error:'请从本机的 AI4Understanding 启动入口打开。'});
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' data: blob: https:; font-src 'self' data: blob:; connect-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src 'self'; frame-ancestors 'none'; form-action 'self'");
    if(req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin)) return deny();
    const cookieName = 'ai4u_local_'+port;
    const trusted = (req.headers.cookie || '').split(/;\s*/).some(v => v.startsWith(cookieName+'=') && equal(v.slice(cookieName.length+1),session));
    const post = req.method === 'POST';
    if (path === '/__local/ticket' && post) {
      const n = req.headers['x-launch-challenge'];
      if (!/^[a-f0-9]{64}$/.test(n || '') || !equal(mac(key,'open:'+n),req.headers['x-launch-proof'])) return deny();
      const t=ticket(); return reply(res,200,{ticket:t,proof:mac(key,'reader:'+n+':'+t)});
    }
    if (req.headers['sec-fetch-site'] === 'cross-site' || (post && req.headers.origin !== origin)) return deny();
    if (path === '/open' && req.method === 'GET') return reply(res,200,html+'<script src="/__local/connect.js"></script></html>','text/html; charset=utf-8');
    if (path === '/__local/connect.js' && req.method === 'GET') return reply(res,200,
      "(async()=>{let t=location.hash.slice(1);history.replaceState(null,'','/open');try{if(t){const r=await fetch('/__local/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(t)});if(!r.ok)throw Error()}else if(!(await fetch('/__local/state')).ok)throw Error();location.replace('/')}catch{document.getElementById('status').textContent='本次启动链接已过期。请再次双击「打开 AI4Understanding」。'}})();",'text/javascript; charset=utf-8');
    if(path === '/__local/session' && post) {
      const t=await jsonBody(req,256); const expiry=tickets.get(t); tickets.delete(t);
      if(!expiry || expiry < Date.now()) return deny();
      res.setHeader('Set-Cookie',cookieName+'='+session+'; Path=/; HttpOnly; SameSite=Strict');
      return reply(res,200,{ok:true});
    }
    if(!trusted) return deny();
    if(path === '/__local/state' && req.method === 'GET') return reply(res,200,{ready:true});
    if(path === '/' && req.method === 'GET') {
      const pending=await getPending();
      if(pending) return reply(res,200,html.replace('正在打开本机阅读器…','正在校验桌面备份并打开独立副本。请稍候，不要关闭窗口。')+'<script src="/__local/bridge.js"></script><script type="module" src="/__local/restore.js"></script></html>','text/html; charset=utf-8');
      const index=await fs.readFile(join(appDir,'dist','index.html'),'utf8');
      return reply(res,200,index.replace('<head>','<head><script src="/__local/bridge.js"></script>'),'text/html; charset=utf-8');
    }
    if(req.method === 'GET' && ['/__local/bridge.js','/__local/restore.js'].includes(path)) return reply(res,200,await fs.readFile(join(appDir,path.endsWith('bridge.js')?'browser-bridge.js':'restore.js')),'text/javascript; charset=utf-8');
    if(path === '/__local/seed' && req.method === 'GET') {
      const pending=await getPending(); if(!pending) return reply(res,404,null);
      res.setHeader('X-Copy-SHA256',pending.sha256);
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      await require('node:stream/promises').pipeline(require('node:fs').createReadStream(locations.seed),res);
      return true;
    }
    if(path === '/__local/restored' && post) {
      const result=await jsonBody(req,2048), pending=await getPending();
      if(!pending || !equal(result?.sha256,pending.sha256) || !['documents','conversations','wikiRevisions','cards'].every(k=>Number.isSafeInteger(result[k]) && result[k]>=0)) return deny();
      const receipt=JSON.stringify({sha256:pending.sha256,createdAt:pending.createdAt,documents:result.documents,conversations:result.conversations,wikiRevisions:result.wikiRevisions,cards:result.cards});
      await fs.writeFile(locations.receipt+'.tmp',receipt,{mode:0o600}); await fs.rename(locations.receipt+'.tmp',locations.receipt);
      await fs.unlink(locations.pending);
      // Remove only our temporary transfer file. Never open the desktop profile here.
      await fs.unlink(locations.seed).catch(()=>{});
      return reply(res,200,{ok:true});
    }
    if(path === '/__local/ready' && post) { onReady(); return reply(res,200,{ok:true}); }
    if(path === '/__local/restore-status' && post && await getPending()) {
      const s=await jsonBody(req,128);
      if(!['read','restore','workspace','attachments','wiki'].includes(s.stage)) return deny();
      await fs.writeFile(join(root,'restore-status.json'),JSON.stringify({stage:s.stage,at:Date.now()}),{mode:0o600});
      return reply(res,200,{ok:true});
    }
    if(path.startsWith('/__local/store/') && post) {
      const name=path.slice('/__local/store/'.length), action=allowed.get(name);
      if(!action) return reply(res,404,null);
      try {
        const large=['wiki.importHistory','backups.begin','backups.write','backups.baseline'].includes(name);
        const value=await action(await jsonBody(req,large?380_000_000:name==='backups.append'?360_000:12_000_000));
        return name==='backups.read' ? reply(res,200,value,'text/plain; charset=utf-8') : reply(res,200,value);
      } catch(e) { return reply(res,400,{error:e.message || '本机资料操作未完成。'}); }
    }
    if(path.startsWith('/__local/')) return reply(res,404,null);
    return false;
  }
  return {route,ticket,mac,locations};
}
module.exports = {makeLocalReader,hex,mac,equal};
