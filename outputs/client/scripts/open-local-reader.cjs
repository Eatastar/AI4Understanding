// Entry point of the local web distribution. No Electron executable or desktop
// preload runs here. The browser uses its supported app-window and profile options.
const fs=require('node:fs/promises');
const {join,dirname,resolve}=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createHash}=require('node:crypto');
const {existsSync}=require('node:fs');
const appDir=__dirname;
const {makeLocalReader,hex,mac,equal}=require('./local-reader.cjs');
const {createBackupStore}=require('./backup-store.cjs');
const {createWikiStore}=require('./wiki-store.cjs');
const {createKnowledgeStore}=require('./knowledge-store.cjs');
const {createProfileStore}=require('./profile-store.cjs');
const {createAppServer}=require('./server.cjs');
const {version}=require('./reader-version.json');
const {setTimeout:delay}=require('node:timers/promises');
const port=43827;
const defaultDir=()=>join(process.env.LOCALAPPDATA,'AI4Understanding','LocalReader');
async function prepareDesktopCopy(source,target) {
  // Exclusive staging: never hydrate an already-used independent profile, or write to the source.
  if(resolve(source).toLowerCase()===resolve(target).toLowerCase()) throw Error('资料库不能相同。');
  await fs.mkdir(dirname(target),{recursive:true}); await fs.mkdir(target,{recursive:false});
  const store=createBackupStore({directory:join(source,'Backups'),version});
  const [latest]=await store.list(); if(!latest) throw Error('未找到桌面自动备份。');
  const text=await store.read(latest.id); const sha256=createHash('sha256').update(text).digest('hex');
  await fs.writeFile(join(target,'desktop-copy.json.tmp'),text,{flag:'wx',mode:0o600});
  await fs.rename(join(target,'desktop-copy.json.tmp'),join(target,'desktop-copy.json'));
  await fs.writeFile(join(target,'copy-pending.json'),JSON.stringify({sha256,createdAt:latest.createdAt}),{flag:'wx',mode:0o600});
  return {createdAt:latest.createdAt,bytes:Buffer.byteLength(text)};
}
function chooseBrowser(root) {
  const platforms=[
    ['Chrome',join(process.env.ProgramFiles,'Google','Chrome','Application','chrome.exe')],
    ['Edge',join(process.env['ProgramFiles(x86)'] || process.env.ProgramFiles,'Microsoft','Edge','Application','msedge.exe')],
  ];
  const used=platforms.find(([n])=>existsSync(join(root,'Browser-'+n)));
  if(used && !existsSync(used[1])) throw Error('请重新安装原先使用的 '+used[0]+'。独立阅读资料仍然保留。');
  const b=used||platforms.find(([,p])=>existsSync(p));
  if(!b) throw Error('未找到 Chrome 或 Microsoft Edge。');
  return b;
}
async function start({root=defaultDir(),listenPort=port,browserArgs=[],onWindow,openWindow=true}={}) {
  await fs.mkdir(root,{recursive:true});
  const [browserName,executable]=chooseBrowser(root);
  const origin='http://127.0.0.1:'+listenPort, statePath=join(root,'active-reader.json');
  function open(ticket,hosted) {
    if(!openWindow) return;
    const child=spawn(executable,['--user-data-dir='+join(root,'Browser-'+browserName),'--app='+origin+'/open#'+ticket,
      '--no-first-run','--no-default-browser-check','--disable-background-mode','--disable-sync','--disable-background-networking',...browserArgs],{stdio:'ignore',windowsHide:false});
    child.on('error',()=>{if(hosted) void stop();});
    const when=Date.now(); child.once('exit',()=>{if(hosted && Date.now()-when>3000) setTimeout(()=>void stop(),1500).unref();});
    child.unref(); onWindow?.(child.pid);
  }
  const key=hex(), serverOptions={env:{AI_BASE_URL:'https://api.deepseek.com',AI_MODEL:'deepseek-flash'},allowDevOrigins:false,timeoutMs:300000,distDir:join(appDir,'dist'),profileStore:createProfileStore({filePath:join(root,'model-settings.json')})};
  let ready=false;
  const local=makeLocalReader({root,appDir,storeDir:join(root,'Library'),version,key,createBackupStore,createWikiStore,createKnowledgeStore,
    onReady:()=>{if(!ready){ready=true; void fs.writeFile(join(root,'last-open.json'),JSON.stringify({at:Date.now(),pid:process.pid,version}),{mode:0o600}).catch(()=>{});}}});
  const server=createAppServer({...serverOptions,localBrowserRequest:local.route});
  async function stop(){
    if(!server.listening)return;
    server.closeIdleConnections(); await new Promise(r=>server.close(r));
  }
  try {server.listen(listenPort,'127.0.0.1');await once(server,'listening');}
  catch(e) {
    if(e.code!=='EADDRINUSE') throw e;
    // Authenticate the listener before sending the browser there, including on double clicks.
    for(let i=0;i<12;i++){
      try {
        const existing=JSON.parse(await fs.readFile(statePath,'utf8')); const n=hex();
        if(existing.port!==listenPort || !/^[0-9a-f]{64}$/.test(existing.key)) throw Error();
        const rsp=await fetch(origin+'/__local/ticket',{method:'POST',headers:{'x-launch-challenge':n,'x-launch-proof':mac(existing.key,'open:'+n)},signal:AbortSignal.timeout(1000),redirect:'error'});
        if(!rsp.ok) throw Error();
        const data=await rsp.json(); if(!equal(mac(existing.key,'reader:'+n+':'+data.ticket),data.proof)) throw Error();
        open(data.ticket,false);return {existing:true};
      }catch{await delay(125);}
    }
    throw Error('本机阅读端口已被占用，未打开身份不明的服务。');
  }
  try{
    const temp=statePath+'.'+process.pid+'.tmp';
    await fs.writeFile(temp,JSON.stringify({port:listenPort,key,pid:process.pid}),{flag:'wx',mode:0o600}); await fs.rename(temp,statePath);
    const first=local.ticket(); open(first,true);
    return {existing:false,origin,first,stop,server};
  }catch(e){await stop();throw e;}
}
if(require.main===module){
  const args=process.argv.slice(2);
  const work=!args.length?start():args.length===1 && args[0]==='--restore-desktop-copy'
    ?prepareDesktopCopy(join(process.env.APPDATA,'MarginChat'),defaultDir()).then(r=>console.log('Verified snapshot time:',new Date(r.createdAt).toISOString(),'bytes:',r.bytes))
    :Promise.reject(Error('未知启动参数。'));
  work.catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={start,prepareDesktopCopy};
