const encoder = new TextEncoder();
export const DEFAULT_INPUT_CAP = 12000;
export const MAX_INPUT_CAP = 200000;
// Local allowance only. Providers report the actual multimodal input after generation.
export function selectionImageReserve(width, height) {
  return 512 + 4 * Math.ceil(width / 32) * Math.ceil(height / 32);
}

// Text-only envelope checked by the transports, before any image reservation.
// Keep planning and the Wiki receipt on the same basis as the final guard.
export function readerTextBody(messages, {connection, outputCap, purpose}) {
  const {model='', apiFormat, baseURL} = connection ?? {};
  const common = {model, stream:true};
  if (!apiFormat || apiFormat==='openai-responses') {
    return {...common, input:messages, max_output_tokens:outputCap, ...(apiFormat?{store:false}:{})};
  }
  if (apiFormat==='anthropic-messages') {
    const system = messages.filter(m=>m.role==='system').map(m=>({type:'text',text:m.content}));
    return {...common, ...(system.length?{system}:{}), messages:messages.filter(m=>m.role!=='system'), max_tokens:outputCap};
  }
  const host = new URL(baseURL).hostname;
  const known = host==='api.openai.com' || host==='api.deepseek.com';
  return {...common, messages,
    ...(host==='api.openai.com'?{max_completion_tokens:outputCap}:known || purpose==='wiki'?{max_tokens:outputCap}:{}),
    ...(known?{stream_options:{include_usage:true}}:{})};
}

// Both the planner and the transport count the actual serialized text. The
// margin covers role framing. This is a local estimate, not provider usage.
export function countReaderInput(value) {
  const wire = JSON.stringify(value);
  let ascii = 0, punctuation = 0, otherBytes = 0;
  for (const char of wire) {
    const code = char.codePointAt(0);
    if (code < 128) {
      if (/[A-Za-z0-9\s]/u.test(char)) ascii++;
      else punctuation++;
    } else otherBytes += code < 2048 ? 2 : code < 65536 ? 3 : 4;
  }
  return { estimate: 96 + Math.ceil(ascii / 3 + punctuation + otherBytes / 1.7), upper: 96 + encoder.encode(wire).length };
}

export function checkAnnotationInput(wire,limit) {
  const {estimate}=countReaderInput(wire);
  if (estimate>limit) throw new Error('本轮含引用的完整输入预计 '+estimate+' token，超过输入预算 '+limit+' token。请减少资料或调整阅读设置中的输入上限。');
}

export function hasReaderRates(connection) {
  if (!connection || connection.mode === 'demo' || connection.model !== 'gpt-6.2-sol' || connection.apiFormat !== 'openai-responses') return false;
  try { const url = new URL(connection.baseURL); return url.origin === 'https://api.openai.com' && /^\/v1\/?$/u.test(url.pathname); }
  catch { return false; }
}

// OpenAI standard text rates, 2026-11-27. No service tier, cache retention
// extension, tools, or images are requested by this reader path.
export function readerCostLimit(upper, output) {
  const long = upper > 272000;
  return (upper * (long ? 5 : 2.5) + output * (long ? 15 : 10)) / 1000000;
}
export function receiptCost(usage) {
  const { inputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write } = usage ?? {};
  if (![input,output,read,write].every(n => Number.isSafeInteger(n) && n >= 0) || read + write > input) return;
  const factor = input > 272000 ? 2 : 1;
  return (((input-read-write)*2 + read*0.1 + write*2.5)*factor + output*(factor===2 ? 15 : 10)) / 1000000;
}

export function checkReaderBudget(body, guard, connection) {
  const wiki=guard?.purpose==='wiki';
  if (!guard || !Number.isInteger(guard.inputCap) || guard.inputCap < 256 || guard.inputCap > (wiki?2000000:MAX_INPUT_CAP) ||
      (wiki ? !Number.isSafeInteger(guard.outputCap) || guard.outputCap<1 || guard.outputCap>128000 ||
        (guard.contextWindow!==undefined && (!Number.isSafeInteger(guard.contextWindow)||guard.contextWindow<=0) || guard.modelInputCap!==undefined && (!Number.isSafeInteger(guard.modelInputCap)||guard.modelInputCap<=0)) : ![2048,4096].includes(guard.outputCap)) ||
      (guard.maxUSD !== undefined && (!Number.isFinite(guard.maxUSD) || guard.maxUSD <= 0))) throw new Error(wiki?'Wiki 整理预算无效，请检查输入、输出和金额设置。':'阅读资料预算无效，请检查阅读设置。');
  const count = countReaderInput(body);
  if (wiki && guard.modelInputCap && count.estimate>guard.modelInputCap) throw new Error('预计输入 '+count.estimate+' token，超过服务商报告的模型输入上限 '+guard.modelInputCap+' token。请减少资料或更换模型。');
  if (wiki && guard.contextWindow && count.estimate+guard.outputCap>guard.contextWindow) throw new Error('预计输入 '+count.estimate+' token，加上预留输出 '+guard.outputCap+'，超过服务商报告的上下文窗口 '+guard.contextWindow+' token。请减少资料或调低预留输出。');
  if (count.estimate > guard.inputCap) throw new Error(wiki?'本次完整输入预计 '+count.estimate+' token，Wiki 输入预算为 '+guard.inputCap+' token。请调整预算或取消部分参考资料。':'本次必需原文超过输入上限，请缩小选区、选择按需引用或提高阅读预算。');
  if (guard.maxUSD !== undefined) {
    if (!hasReaderRates(connection)) throw new Error(wiki?'此连接没有可核实的单价，无法保证 '+guard.maxUSD+' 美元上限。可切换有单价的连接，或在 Wiki 预算中改用 token 限额。':'此连接没有可核实的单价，无法按金额限定本次请求。可使用输入 token 上限。');
    const cost=readerCostLimit(count.upper,guard.outputCap);
    if (cost>guard.maxUSD) throw new Error(wiki?'预计输入 '+count.estimate+' token，预留输出 '+guard.outputCap+' token，保守费用上界 '+cost.toFixed(5)+' 美元，超过本次 '+guard.maxUSD+' 美元预算。请调整 Wiki 预算或所选资料。':'本次请求的保守费用估算超过单题金额上限，请调整阅读预算或选区。');
  }
  return count;
}
