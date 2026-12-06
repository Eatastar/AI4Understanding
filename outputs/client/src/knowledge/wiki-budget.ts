import { discoverModels, type DiscoveredModel } from '../adapters/model';
import { readReaderOptions } from '../adapters/reader-policy';
import type { ModelSettings } from '../domain/types';

const key='ai4u.wiki.budget.v1';
export interface WikiBudget {inputCap:number;outputCap:number;maxUSD?:number}
export function validateWikiBudget(input:string,output:string,cost:string):WikiBudget {
  const inputCap=Number(input),outputCap=Number(output),maxUSD=cost.trim()?Number(cost):undefined;
  if (!Number.isSafeInteger(inputCap) || inputCap<256 || inputCap>2000000 ||
      !Number.isSafeInteger(outputCap) || outputCap<1 || outputCap>128000 ||
      maxUSD!==undefined && (!Number.isFinite(maxUSD) || maxUSD<=0))
    throw Error('请输入 256–2,000,000 的输入上限、1–128,000 的输出上限及正数金额。金额可留空。');
  return {inputCap,outputCap,maxUSD};
}
export function readWikiBudget():WikiBudget {
  try {
    const saved=JSON.parse(localStorage.getItem(key) ?? 'null');
    if(saved) return validateWikiBudget(String(saved.inputCap),String(saved.outputCap),String(saved.maxUSD ?? ''));
  } catch { /* Invalid preferences fall back to the existing monetary guard. */ }
  return {inputCap:96000,outputCap:8192,maxUSD:readReaderOptions().maxUSD};
}
export function saveWikiBudget(budget:WikiBudget){
  try {localStorage.setItem(key,JSON.stringify(budget));} catch { /* The current request still uses this budget. */ }
}
let last:{key:string;time:number;model?:DiscoveredModel}|undefined;
export async function wikiModelCapacity(settings:ModelSettings,signal:AbortSignal) {
  if(settings.mode!=='api' || !settings.activeProfileId) return;
  const key=JSON.stringify([settings.activeProfileId,settings.baseURL,settings.apiFormat,settings.model]);
  if(last?.key===key && Date.now()-last.time<300000) return last.model;
  let model:DiscoveredModel|undefined;
  try {
    const models=await discoverModels({id:settings.activeProfileId,apiFormat:settings.apiFormat,baseURL:settings.baseURL},AbortSignal.any([signal,AbortSignal.timeout(3000)]));
    model=models.find(item=>item.id===settings.model);
  } catch {signal.throwIfAborted();}
  last={key,time:Date.now(),model};
  return model;
}

