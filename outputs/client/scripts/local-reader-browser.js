// Browser-only adapter. The service serves it only to the authenticated local window.
(() => {
  async function call(name,value) {
    const r=await fetch('/__local/store/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value??null)});
    if(!r.ok) throw new Error((await r.json().catch(()=>({}))).error || '本机阅读服务不可用，请重新打开阅读器。');
    return name==='backups.read'?r.text():r.json();
  }
  const group=(prefix,names)=>Object.fromEntries(names.map(n=>[n,v=>call(prefix+'.'+n,v)]));
  const wiki=group('wiki',['list','listTrash','trash','recoverTrash','purgeTrash','save','history','revision','restore','exportHistory','snapshotWithCards']);
  wiki.importHistory=(pages,cards,validateOnly)=>call('wiki.importHistory',{pages,cards,validateOnly});
  const backups=group('backups',['list','read','write','baseline','remove','begin','finish','abort','upgradeNeeded']);
  backups.append=({id,index,bytes})=>{
    let s=''; for(let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return call('backups.append',{id,index,data:btoa(s)});
  };
  window.learnSomething={wiki,knowledge:group('knowledge',['list','save','remove','importCards']),backups,
    onPrepareClose(handler) {
      const save=()=>{ document.dispatchEvent(new Event('learn:save-edits')); };
      const close=async e=>{
        if(!(e.altKey && e.shiftKey && e.code==='KeyQ')) return;
        e.preventDefault();try { await handler(); window.close(); } catch { window.alert('保存未完成，阅读器保持打开。请在菜单中检查备份后重试。'); }
      };
      window.addEventListener('pagehide',save); window.addEventListener('keydown',close);
      return ()=>{window.removeEventListener('pagehide',save);window.removeEventListener('keydown',close);};
    }
  };
  const loaded=()=> { if(!document.querySelector('.app-shell,.document-reader')) return;
    observer.disconnect(); void fetch('/__local/ready',{method:'POST'}).catch(()=>{});
  };
  const observer=new MutationObserver(loaded); observer.observe(document.documentElement,{childList:true,subtree:true});
})();
