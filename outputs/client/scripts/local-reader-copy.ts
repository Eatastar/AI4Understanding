import { getDocumentBytes, loadWorkspace, parseWorkspace, restoreWorkspaceWithFiles } from '../src/adapters/storage';
import { snapshotKnowledge } from '../src/adapters/knowledge-backup';
import { WorkspaceCodec } from '../src/domain/workspace-codec';
import Dexie from 'dexie';

// Only used by a new, dedicated browser profile after an explicit local copy request.
const status=document.getElementById('status')!;
let stage='read';
const mark=(next:string)=>{stage=next;};
const sha=async (data:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
const canonical=(value:unknown):string=>JSON.stringify(value,(_k,v)=>v && typeof v==='object' && !Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
async function restore() {
  const r=await fetch('/__local/seed',{cache:'no-store'}); if(!r.ok) throw Error('无法取得本次指定的备份。');
  const raw=await r.arrayBuffer(),hash=await sha(raw);
  if(hash!==r.headers.get('X-Copy-SHA256')) throw Error('备份传输校验未通过，没有写入。');
  const rawText=new TextDecoder().decode(raw), data=JSON.parse(rawText);
  const expected=parseWorkspace(rawText), key='ai4u-local-initial-copy';
  const existing=(await indexedDB.databases()).some(db=>db.name==='margin-chat-workspace');
  if(existing && localStorage.getItem(key)!==hash) throw Error('当前窗口已有资料。为避免覆盖，未导入备份。');
  localStorage.setItem(key,hash);
  mark('restore');
  let committed=existing;
  if(existing) {
    // An interrupted first import can create the database before its atomic
    // workspace write. Only retry if that database still has no records at all.
    const probe=new Dexie('margin-chat-workspace');
    try { await probe.open(); committed=await probe.table('workspaces').count()>0 || await probe.table('documents').count()>0; }
    finally { probe.close(); }
  }
  if(!committed) await restoreWorkspaceWithFiles(data);
  // On recovery after an interrupted import, finish the existing journal first.
  // Never replace an existing workspace just because verification did not pass.
  mark('workspace'); const actual=await loadWorkspace();
  const codec=new WorkspaceCodec(), packed=codec.pack(expected), got=new WorkspaceCodec().pack(actual);
  const rows=(x:typeof packed)=>x.rows.map(v=>[v.id,v.kind,canonical(v.data)]).sort((a,b)=>a[0].localeCompare(b[0]));
  if(canonical(packed.header.conversationIds)!==canonical(got.header.conversationIds) || canonical(rows(packed))!==canonical(rows(got))) throw Error('文献、问答或批注记录未完整恢复。已保留备份副本。');
  const attachments=expected.conversations.flatMap(c=>c.documents||[]);
  mark('attachments');
  const originals=new Map<string,string>((data.documentFiles||[]).map((f:{documentId:string;data:string})=>[f.documentId,f.data]));
  for(const doc of attachments){
    const file=await getDocumentBytes(doc.id), source=originals.get(doc.id);
    if(!file || file.length!==doc.size || typeof source!=='string') throw Error('有原始附件未完整恢复。');
    const bytes=Uint8Array.from(atob(source),c=>c.charCodeAt(0));
    if(await sha(bytes.buffer)!==await sha(new Uint8Array(file).buffer)) throw Error('附件校验未通过。');
  }
  mark('wiki'); const knowledge=await snapshotKnowledge();
  const ids=(list:{id:string;revision?:number}[])=>list.map(x=>[x.id,x.revision||0]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])) || Number(a[1])-Number(b[1]));
  if(!knowledge || canonical(ids(data.knowledge?.wiki||[]))!==canonical(ids(knowledge.wiki)) || canonical(ids(data.knowledge?.cards||[]))!==canonical(ids(knowledge.cards))) throw Error('Wiki 历史或暂存资料未完整恢复，已保留备份副本。');
  const done=await fetch('/__local/restored',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sha256:hash,documents:attachments.length,conversations:actual.conversations.length,wikiRevisions:knowledge.wiki.length,cards:knowledge.cards.length})});
  if(!done.ok) throw Error('恢复核对结果未能保存。');
  location.replace('/');
}
void navigator.locks.request('ai4u-first-private-copy',restore).catch(e=>{
  status.textContent='恢复未完成。桌面版原资料未更改。'+(e instanceof Error?e.message:'请重新打开阅读器。');
  void fetch('/__local/restore-status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({stage})}).catch(()=>{});
});
