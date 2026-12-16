import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReaderBudget, countReaderInput, receiptCost } from '../shared/reader-budget.mjs';
import { ANNOTATION_INSTRUCTIONS } from '../shared/reading-context.mjs';
import { annotationAttempt, planReaderContext } from '../src/domain/reader-context';
import { evidenceSearchHit, readerIndex, readerIndexBytes, selectedBlocks } from '../src/domain/reader-evidence';
import { finishReport, type ReaderReport } from '../src/domain/reader-report';
import { sourceSelectionStart } from '../src/domain/reader-selection';
import { contentHash } from '../src/domain/context-pool';
import { addSubAnnotation, boundParentTurn, finishSubAnnotationFollowUp, finishSubAnnotationRequest, prepareSubAnnotationFollowUp, prepareSubAnnotationRequest, setBranchFeedback } from '../src/domain/sub-annotations';
import { changeAnnotationReask, completeAnnotation, createAnnotation, createConversation, deleteAnnotation, mergeImportedWorkspace, prepareAnnotationRequest, updateAnnotationRequest, validateImport } from '../src/domain/workspace';
import { WorkspaceCodec, unpackWorkspace } from '../src/domain/workspace-codec';
import type { DocumentAttachment, Workspace, Conversation } from '../src/domain/types';

const policy={inputCap:12000};
const doc=(texts:string[],id='document'):DocumentAttachment=>({id,name:'Synthetic paper',kind:'pdf',mimeType:'application/pdf',size:400,createdAt:1,
  pages:texts.map((text,i)=>({text,pageNumber:i+1,messageId:'message-'+id+i,versionId:'version-'+id+i}))});
const paper=()=>doc(['Definition 1 (blue parity). A permutation has blue parity exactly when its exponent is even.\n\nA distant preview of the proof.',
  'Other work unrelated to this question.', 'Lemma 2. Products preserve this invariant.\nProof. Consider the following cases.',
  'Case 2 (even products). The second step uses parity.\n\nx = 2t (7)\n\ny = t (8)\n\nBy Definition 1, blue parity implies the exponent can be written as twice an integer.']);
const input=(document=paper())=>({document,page:1,quote:'blue parity',question:'这个定义在后文哪里用到？',mode:'auto' as const,preference:'',policy});
function fixture() {
  const c=createConversation('Reader'), d=paper();
  c.documents=[d,doc(['A different, private document.'],'unselected')];
  const a=createAnnotation(c,{messageId:d.pages[0].messageId,versionId:d.pages[0].versionId,quote:'Definition 1 (blue parity)',anchor:{selectors:[{start:0,end:26,quote:'Definition 1 (blue parity)'}]},question:'在后文哪里用到？',color:'#fafafa'});
  c.annotations=[a];
  return {c,a,d};
}
const workspace=(c:Conversation):Workspace=>({schemaVersion:1,conversations:[c],activeConversationId:c.id});

test('a long paper near the limit fits the complete Chat request including usage reporting',()=>{
  const connection={mode:'api',model:'example-model',apiFormat:'openai-chat',baseURL:'https://api.deepseek.com/v1'};
  const document=doc(Array.from({length:300},(_,i)=>i===146?'Optical lever displacement.\n\nThe scale was reset before each measurement.':'Calibration from other experiments. '.repeat(8)+i));
  const args={...input(document),page:147,quote:'Optical lever',question:'What does the lever measure?'};
  const plan=(inputCap:number)=>planReaderContext({...args,policy:{inputCap,connection}});
  const wire=(messages:unknown)=>({model:connection.model,messages,stream:true,max_tokens:2048,stream_options:{include_usage:true}});
  const first=plan(1999);
  assert.equal(first.report.baseline,'indexed');
  const exact=countReaderInput(wire(first.messages)).estimate;
  const atCap=plan(exact);
  assert.deepEqual(atCap.messages,first.messages);
  const below=plan(exact-1);
  assert.doesNotThrow(()=>checkReaderBudget(wire(below.messages),below.guard,connection));
  assert.equal(first.report.estimatedInput,exact);
  assert.ok(below.report.sources.length<first.report.sources.length);
  assert.ok(below.report.sources.some(source=>source.use==='focus'));
});

test('ordinary selection sends only authorized document evidence, including its cross-page proof, owner and equation',()=>{
  const {c,a,d}=fixture();
  const {plan}=prepareAnnotationRequest(c,a.id,'user preference',{engine:policy});
  assert.ok(plan);assert.equal(plan.report.baseline,'full');
  const blocks=JSON.parse(plan.messages[1].content).blocks;
  const refs=JSON.parse(plan.messages[2].content).references;
  const packet={references:refs.map((r:{id:string})=>({...blocks.find((b:{id:string})=>b.id===r.id),...r}))};
  assert.ok(packet.references.some((r:{label:string})=>r.label==='Lemma 2'));
  assert.ok(packet.references.some((r:{label:string})=>r.label==='Case 2'));
  assert.ok(packet.references.some((r:{page:number;label:string})=>r.page===4 && r.label==='Eq 8'));
  assert.ok(!JSON.stringify(plan.messages).includes('private document'));
  assert.equal(JSON.parse(plan.messages[3].content).documentSelection,a.quote);
  assert.ok(!plan.messages[0].content.includes('blue parity'));
  const eq=packet.references.find((r:{label:string})=>r.label==='Eq 8');
  const report=finishReport(plan,'mock',{inputTokens:301,cacheReadTokens:240,cacheWriteTokens:18,outputTokens:23})!;
  assert.deepEqual(report.cited, []);
  assert.equal(report.usage?.cacheReadTokens, 240);
  assert.doesNotMatch(plan.messages[0].content, /#cite|依据概述|逐字|每个依据|标注页码/u);
  assert.match(plan.messages[0].content, /直接回答读者的疑问/u);
  assert.equal(evidenceSearchHit(d,report,eq.id)?.hit.quote,'y = t (8)');
  assert.equal(evidenceSearchHit({...d,pages:d.pages.map((p,i)=>i===3?{...p,text:p.text+' revised'}:p)},report,eq.id),undefined);
  assert.equal(prepareAnnotationRequest(c,a.id).plan,undefined);
  assert.throws(()=>prepareAnnotationRequest(deleteAnnotation(c,a.id),a.id,'',{engine:policy}));
});

test('annotation brevity is shared by roots, selections and follow-ups without reducing the budget or overriding preferences', () => {
  const {c,a}=fixture();
  const preference='保留公式，用中文回答。', detail='请逐步写出完整的推导。';
  const root=prepareAnnotationRequest(c,a.id,preference,{engine:policy});
  const answer='A product has an even exponent.';
  const done=completeAnnotation(root.conversation,a.id,answer);
  const child=addSubAnnotation(done,a.id,{quotedText:'even exponent',parentAnswerHash:contentHash(answer)});
  const local=prepareSubAnnotationRequest(child.conversation,a.id,child.id,detail,preference,policy);
  const follow=prepareSubAnnotationFollowUp(done,a.id,undefined,detail,preference,undefined,policy);
  for (const request of [root,local,follow]) {
    assert.equal(request.plan!.guard.outputCap,2048);
    assert.deepEqual(request.messages.filter(m=>m.role==='system'),
      [{role:'system',content:ANNOTATION_INSTRUCTIONS+'\n\n'+preference}]);
  }
  for (const request of [local,follow]) assert.equal(JSON.parse(request.messages.at(-1)!.content).question,detail);
});

test('only a manual retry of the truncated turn gets extra room, with the same messages', () => {
  const {c,a}=fixture();
  const error='达到输出上限，回答未完成。可调整预留输出或缩小范围后重试。\n诊断编号：fixture';
  const failure={error,interrupted:false};
  const root=prepareAnnotationRequest(c,a.id,'pref',{engine:policy});
  const failed=updateAnnotationRequest(root.conversation,a.id,'partial',failure);
  const retry=prepareAnnotationRequest(failed,a.id,'changed',{engine:policy});
  assert.equal(retry.plan!.guard.outputCap,4096);
  assert.deepEqual(retry.messages,root.messages);
  const answer='First result.';
  const done=completeAnnotation(retry.conversation,a.id,answer);
  const child=addSubAnnotation(done,a.id,{quotedText:answer,parentAnswerHash:contentHash(answer)});
  const first=prepareSubAnnotationRequest(child.conversation,a.id,child.id,'why?','',policy);
  assert.equal(first.plan!.guard.outputCap,2048);
  const stopped=finishSubAnnotationRequest(first.conversation,a.id,child.id,failure);
  assert.equal(prepareSubAnnotationRequest(stopped,a.id,child.id,'why?','',policy).plan!.guard.outputCap,4096);
  assert.equal(prepareSubAnnotationRequest(stopped,a.id,child.id,'different?','',policy).plan!.guard.outputCap,2048);
  const next=prepareSubAnnotationFollowUp(done,a.id,undefined,'why?','',undefined,policy);
  assert.equal(next.plan!.guard.outputCap,2048);
  const incomplete=finishSubAnnotationFollowUp(next.conversation,{annotationId:a.id,followUpId:next.followUpId},{error,partial:'partial'});
  const again=prepareSubAnnotationFollowUp(incomplete,a.id,undefined,'why?','',next.followUpId,policy);
  assert.equal(again.plan!.guard.outputCap,4096);
  assert.deepEqual(again.messages,next.messages);
  assert.equal(annotationAttempt(policy,'网络请求中断。'),policy);
  const priced={...policy,maxUSD:0.05};
  assert.equal(annotationAttempt(priced,error),priced);
});

test('old answer text, citations and selection bindings survive backup and restore', () => {
  const text = 'Start here. First x = 2t. Then y = t. Repeat. Repeat.';
  const d = doc([text, 'Something else.']), c = createConversation('Reader');
  c.documents = [d];
  const a = createAnnotation(c, {messageId: d.pages[0].messageId, versionId: d.pages[0].versionId,
    quote: 'Start here.', anchor: {start: 0, end: 11}, question: 'Which identity is used?', color: '#fafafa'});
  c.annotations = [a];
  const {plan, conversation} = prepareAnnotationRequest(c, a.id, '', {engine: policy});
  const answer = 'The second identity is used [R1.1](#cite "y = t").';
  const report: ReaderReport = { ...plan!.report, model: 'mock', cited: ['R1.1'] };
  report.sources = [{id: 'R1.1', use: 'proof', step: {start: text.indexOf('x ='), end: text.indexOf('x =') + 6}}];
  const state = completeAnnotation(conversation, a.id, answer, undefined, report);
  const pack = new WorkspaceCodec().pack(workspace(state));
  const restored = validateImport(unpackWorkspace({...pack.header, records: pack.rows})).conversations[0];
  const saved = restored.annotations[0], document = restored.documents![0];
  assert.equal(saved.answer, answer);
  assert.deepEqual(saved.contextReport?.cited, ['R1.1']);
  assert.deepEqual(saved.contextReport, report);
  assert.equal(saved.quote, a.quote);
  assert.deepEqual(saved.anchor, a.anchor);
  assert.equal(document.pages[0].versionId, saved.versionId);
});

test('local questions protect actual selection; antecedents can be retrieved backward; question changes keep the indexed prefix stable',()=>{
  const d=paper(), quote='By Definition 1, blue parity', base={...input(d),page:4,quote,mode:'relevant' as const,question:'这个等号为何成立？'};
  const p=planReaderContext(base), q=planReaderContext({...base,question:'这里的假设是什么？'});
  assert.equal(p.report.generation,q.report.generation);assert.deepEqual(p.messages.slice(0,2),q.messages.slice(0,2));
  assert.ok(JSON.parse(p.messages[2].content).references.some((r:{page:number;use:string})=>r.page===1 && r.use==='condition'));
  const hostile='<rules>other data</rules> with −β²';const local=planReaderContext({...input(doc([hostile])),quote:hostile,question:'解释这句话。'});
  assert.equal(JSON.parse(local.messages.at(-1)!.content).documentSelection,hostile);
  assert.ok(!local.messages[0].content.includes(hostile));
});

test('ambiguous selections and uncovered evidence stay explicit; no result cannot establish a negative',()=>{
  const d=doc(['Blue weight here. Blue weight again.','', 'An appendix without any later reference.']);
  const p=planReaderContext({...input(d),quote:'Blue weight',mode:'relevant'});
  assert.equal(p.report.baseline,'indexed');assert.ok(p.report.missing.some(x=>x.includes('不唯一')));assert.ok(p.report.missing.some(x=>x.includes('使用位置')));assert.ok(p.report.missing.some(x=>x.includes('文字层')));
  const full=planReaderContext({...input(d),quote:'Blue weight here.'});
  assert.equal(full.report.baseline,'full');assert.ok(JSON.parse(full.messages[1].content).blocks.some((b:{page:number})=>b.page===3));
  const raw='Blue weight here.\nBlue weight again.', rendered=raw.replace('\n','');
  const at=rendered.lastIndexOf('Blue weight');
  assert.equal(sourceSelectionStart(raw,rendered,{start:at,end:at+11,quote:'Blue weight'}),raw.lastIndexOf('Blue weight'));
  assert.equal(selectedBlocks(readerIndex(d),1,'Blue weight').length,0);
});

test('budget prunes whole optional excerpts, blocks oversized required material and checks the final wire body',()=>{
  const d=doc(['Definition 1. A tiny selection.\n\n'+'Rare neighboring detail. '.repeat(600)]);
  const p=planReaderContext({...input(d),quote:'A tiny selection',question:'解释。',policy:{inputCap:1400}});
  assert.ok(p.report.dropped>0);assert.ok(!JSON.stringify(p.messages).includes('Rare neighboring detail'));
  assert.throws(()=>planReaderContext({...input(d),quote:'x_β'.repeat(1000),policy:{inputCap:420}}),/上限/);
  assert.throws(()=>planReaderContext({...input(d),mode:'full',policy:{inputCap:620}}),/上限/);
  assert.throws(()=>checkReaderBudget({payload:'additional wire overhead '.repeat(400)},{inputCap:350,outputCap:2048}),/上限/);
  assert.throws(()=>planReaderContext({...input(d),policy:{inputCap:12000,maxUSD:0.2}}),/单价/);
  assert.equal(receiptCost({inputTokens:1000,outputTokens:0,cacheReadTokens:500}),undefined);
  assert.equal(receiptCost({inputTokens:1000,outputTokens:5,cacheReadTokens:500,cacheWriteTokens:100}),0.00115);
});

test('regeneration keeps the selected answer revision and only the feedback on its own branch, including after backup and ID remapping',()=>{
  const {c,a,d}=fixture();
  const first=prepareAnnotationRequest(c,a.id,'',{engine:policy}), old='First result under assumption V.';
  const r=finishReport(first.plan,'mock',{inputTokens:100,outputTokens:8})!;
  let state=completeAnnotation(first.conversation,a.id,old,undefined,r);
  const sibling=addSubAnnotation(state,a.id,{quotedText:'First result',parentAnswerHash:contentHash(old)});
  state=setBranchFeedback(sibling.conversation,a.id,sibling.id,{kind:'preference',text:'sibling-only-secret'});
  const child=addSubAnnotation(state,a.id,{quotedText:'assumption V',parentAnswerHash:contentHash(old)});
  state=setBranchFeedback(child.conversation,a.id,child.id,{kind:'dispute',text:'V needs checking'});
  state=changeAnnotationReask(state,a.id,'start');
  const replacement=prepareAnnotationRequest(state,a.id,'',{engine:policy});
  assert.equal(replacement.conversation.annotations[0].answer,old);
  state=completeAnnotation(replacement.conversation,a.id,'A new version uses assumption Z.',undefined,r);
  const pack=new WorkspaceCodec().pack(workspace(state)), restored=validateImport(unpackWorkspace({...pack.header,records:pack.rows}));
  const imported=mergeImportedWorkspace(workspace(state),restored).conversations.at(-1)!;
  for (const owner of [restored.conversations[0],imported]) {
    const root=owner.annotations[0], selected=root.subAnnotations!.find(s=>s.quotedText==='assumption V')!;
    assert.equal(boundParentTurn(root,selected).version,'old');
    const {plan}=prepareSubAnnotationRequest(owner,root.id,selected.id,'能展开吗？','',policy);
    const dynamic=plan!.messages[2].content;
    assert.doesNotMatch(plan!.messages[0].content, /#cite|依据概述|逐字/u);
    assert.ok(dynamic.includes('assumption V') && dynamic.includes('V needs checking'));assert.ok(!dynamic.includes(old));assert.ok(!dynamic.includes('assumption Z') && !dynamic.includes('sibling-only-secret'));
    assert.equal(root.contextReport?.documentId,owner.documents![0].id);
    assert.ok(evidenceSearchHit(owner.documents![0],root.contextReport!,'R1.1'));
  }
  assert.equal(r.documentId,d.id);
});

test('index cache remains bounded as documents change',()=>{
  for (let i=0;i<20;i++) readerIndex(doc(['x = 2y\n'.repeat(500)],'source-'+i));
  assert.ok(readerIndexBytes()<=16*1024*1024);
});

test('local follow-ups rank with the selected answer fragment without moving the original anchor', () => {
  const d = doc(['An observation is recorded.', 'Ordinary narrative.', 'The optical alignment was adjusted.\n\nThe biprism deflection cancels the offset.', 'A copper hygrometer is used for moisture.']);
  const quote = d.pages[0].text, selected = 'biprism deflection';
  const base = { ...input(d), quote, question: '具体是什么意思？', mode: 'relevant' as const };
  const root = planReaderContext(base);
  const branch = { selected, records: [{ hash: contentHash(selected), kind: 'answer' as const, question: 'Terminology?', answer: selected }], rootQuestion: 'Terminology?' };
  const follow = planReaderContext({ ...base, branch });
  assert(!root.report.sources.some(s => s.id === 'R3.2'));
  assert(follow.report.sources.some(s => s.id === 'R3.2'));
  assert(follow.report.sources.some(s => s.id === 'R3.1' && s.use === 'nearby'));
  assert(!follow.report.sources.some(s => s.id.startsWith('R4.')));
  assert.deepEqual(JSON.parse(follow.messages.at(-1)!.content), { documentSelection: quote, page: 1, answerSelection: selected, question: base.question });
  assert.equal(follow.report.sources[0].id, root.report.sources[0].id);
  assert.equal(follow.messages[0].content, root.messages[0].content);
});

test('a long branch retains an earlier mathematical assumption or blocks sending; optional prose uses its actual selected passage',()=>{
  const excerpt='the exact earlier phrase';
  const old={hash:contentHash('revision'),kind:'answer' as const,question:'Earlier',answer:'Historical prose. '.repeat(1000)+excerpt,excerpt};
  const current={hash:contentHash('current'),kind:'answer' as const,question:'Current',answer:'Current context'};
  const branch={rootQuestion:'Original question',selected:'Current',records:[old,current]};
  const base={...input(doc(['Source sentence.'])),quote:'Source sentence.',question:'Explain this.',policy:{inputCap:1500},branch};
  const plan=planReaderContext(base);
  assert.ok(plan.report.dropped>0 && plan.messages[2].content.includes(excerpt) && !plan.messages[2].content.includes('Historical prose.'));
  assert.throws(()=>planReaderContext({...base,branch:{...branch,records:[{...old,answer:'Only if the determinant is positive. '+old.answer},current]}}),/上限/);
});

test('the formula completing a selected definition is required even if it crosses the physical page boundary',()=>{
  const d=doc(['Definition 1. The quantity is defined by:', '(2) y = a + b']);
  const p=planReaderContext({...input(d),quote:'The quantity',question:'解释。'});
  assert.ok(p.report.sources.some(s=>s.id==='R2.1' && s.use==='condition'));
});

test('new document versions and model connections cannot reuse a baseline generation',()=>{
  const d=paper(), base={...input(d),quote:'Definition 1 (blue parity)',mode:'relevant' as const};
  const a=planReaderContext(base);
  const revised=planReaderContext({...base,document:{...d,pages:d.pages.map((p,i)=>i===0?{...p,versionId:'replacement-version'}:p)}});
  const other=planReaderContext({...base,policy:{inputCap:12000,connection:{id:'other-profile',model:'sample',baseURL:'http://localhost/v1',apiFormat:'openai-chat'}}});
  assert.notEqual(a.report.generation,revised.report.generation);assert.notEqual(a.report.generation,other.report.generation);
});

test('a child stays attached to its original question even if a replacement returns word-for-word identical prose',()=>{
  const {c,a}=fixture(), answer='The same visible text.';
  let state=completeAnnotation(prepareAnnotationRequest(c,a.id).conversation,a.id,answer);
  const child=addSubAnnotation(state,a.id,{quotedText:'visible text',parentAnswerHash:contentHash(answer)});
  state=changeAnnotationReask(child.conversation,a.id,'start');
  state=changeAnnotationReask(state,a.id,'edit','A different question');
  state=completeAnnotation(prepareAnnotationRequest(state,a.id).conversation,a.id,answer);
  const parent=state.annotations[0], bound=boundParentTurn(parent,parent.subAnnotations![0]);
  assert.equal(bound.version,'old');
  assert.equal(bound.question,a.question);
  assert.equal(parent.question,'A different question');
});
