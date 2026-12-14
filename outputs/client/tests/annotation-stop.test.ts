import test from 'node:test';
import assert from 'node:assert/strict';
import { streamReply } from '../src/adapters/model';
import { completeAnnotation, createAnnotation, createAssistantMessage, createConversation, createUserMessage, prepareAnnotationRequest, validateImport } from '../src/domain/workspace';

test('同一数据包里停止后不能继续接收字符或把迟到的 done 当作成功', async () => {
  const original = globalThis.fetch, controller = new AbortController(); let answer = '', requestedSignal: AbortSignal | undefined;
  globalThis.fetch = async (_url, init) => {
    requestedSignal = init?.signal as AbortSignal;
    return new Response('data: {"type":"delta","text":"已收到部分回答"}\n\ndata: {"type":"delta","text":"迟到的内容"}\n\ndata: {"type":"done"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  };
  try {
    await assert.rejects(streamReply({ kind: 'annotation', messages: [] }, text => { answer += text; controller.abort(); }, controller.signal), { name: 'AbortError' });
    assert.equal(answer, '已收到部分回答'); assert.equal(requestedSignal, controller.signal);
  } finally { globalThis.fetch = original; }
});

test('停止会唤醒等待中的流读取，已停止的请求不会再发出', async () => {
  const original = globalThis.fetch, controller = new AbortController(); let calls = 0, cancelled = false;
  globalThis.fetch = async () => { calls++; return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'Content-Type': 'text/event-stream' } }); };
  try {
    const running = streamReply({ kind: 'annotation', messages: [] }, () => {}, controller.signal);
    await new Promise(resolve => setImmediate(resolve)); controller.abort();
    await assert.rejects(running, { name: 'AbortError' }); assert.equal(cancelled, true);
    await assert.rejects(streamReply({ kind: 'annotation', messages: [] }, () => {}, controller.signal), { name: 'AbortError' }); assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});

test('批注收到完整 done 就结束，即使连接仍开着且取消回调迟迟不返回', async () => {
  const wire = 'data: {"type":"delta","text":"已"}\n\ndata: {"type":"delta","text":"完成"}\n\ndata: {"type":"done","modelLabel":"mock","usage":{"inputTokens":10,"outputTokens":2}}\n\n';
  const original = globalThis.fetch;
  let answer = '', cancelled = 0;
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(wire)); },
    cancel() { cancelled++; return new Promise<void>(() => {}); },
  });
  globalThis.fetch = async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 1000);
  try {
    const result = await streamReply({ kind: 'annotation', messages: [] }, text => { answer += text; }, stop.signal);
    assert.deepEqual(result, { modelLabel: 'mock', usage: { inputTokens: 10, outputTokens: 2 } });
    assert.equal(answer, '已完成');
    assert.equal(cancelled, 1);
    assert.equal(body.locked, false);
  } finally { clearTimeout(timer); globalThis.fetch = original; }
});

test('模型服务完成事件之后的尾包不会重复写入或让完整回复变成失败', async () => {
  const original = globalThis.fetch;
  const wire = 'data: {"type":"delta","text":"唯一"}\n\ndata: {"type":"done"}\n\ndata: {"type":"delta","text":"重复"}\n\ndata: malformed\n\n';
  globalThis.fetch = async () => new Response(wire, { headers: { 'Content-Type': 'text/event-stream' } });
  let answer = '';
  try {
    await streamReply({ kind: 'annotation', messages: [] }, text => { answer += text; });
    assert.equal(answer, '唯一');
  } finally { globalThis.fetch = original; }
});

test('建立连接或中途读取断开会提示重试，保留最后一批文字且不自动补发', async () => {
  const original = globalThis.fetch;
  let answer = '', requests = 0;
  const request = { kind: 'annotation' as const, messages: [] };
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: {"type":"delta","text":"前"}\n\ndata: {"type":"delta","text":"末"}\n\n')); },
    pull(controller) { controller.error(new TypeError('Failed to fetch')); },
  });
  globalThis.fetch = async () => {
    if (++requests === 1) return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    throw new TypeError('Failed to fetch');
  };
  try {
    await assert.rejects(streamReply(request, text => { answer += text; }), /连接提前结束.*请重试/);
    assert.equal(answer, '前末');
    assert.equal(body.locked, false);
    await assert.rejects(streamReply(request, () => {}), /请重试/);
    assert.equal(requests, 2);
  } finally { globalThis.fetch = original; }
});

test('中断提示不会掩盖服务端诊断或编辑时的应用错误', async () => {
  const original = globalThis.fetch;
  const request = { kind: 'annotation' as const, messages: [] };
  globalThis.fetch = async () => new Response('data: {"type":"delta","text":"前"}\n\ndata: {"type":"error","message":"服务端诊断编号 42"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  try {
    await assert.rejects(streamReply(request, () => {}), /服务端诊断编号 42/);
    await assert.rejects(streamReply(request, () => { throw new TypeError('编辑失败'); }), /编辑失败/);
  } finally { globalThis.fetch = original; }
});

test('中断跨保存后仍重试原上下文，成功后需显式重新提问', () => {
  const conversation = createConversation('停止与重试');
  const message = createAssistantMessage('完整原文', 'complete'); conversation.messages = [createUserMessage('原始主问题'), message];
  const annotation = createAnnotation(conversation, { messageId: message.id, versionId: message.activeVersionId, quote: '原文', anchor: {}, color: '#ffe099', question: '解释一下' }); conversation.annotations = [annotation];
  const first = prepareAnnotationRequest(conversation, annotation.id, '首次规则');
  const interrupted = { ...first.conversation, messages: [...first.conversation.messages, createUserMessage('后来的新问题')], annotations: first.conversation.annotations.map(a => ({ ...a, status: 'interrupted' as const, answer: '部分回答' })) };
  const reloaded = validateImport({ schemaVersion: 1, activeConversationId: conversation.id, conversations: [interrupted] }).conversations[0];
  const retry = prepareAnnotationRequest(reloaded, annotation.id, '后来的新规则');
  assert.deepEqual(retry.messages, first.messages); assert.equal(retry.annotation.answer, '');
  const completed = completeAnnotation(retry.conversation, annotation.id, '完整解释');
  assert.throws(() => prepareAnnotationRequest(completed, annotation.id, '再次提问'), /一次|单次/);
});
