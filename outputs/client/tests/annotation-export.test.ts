import assert from 'node:assert/strict';
import test from 'node:test';
import { annotationFileStem, annotationMarkdown, documentExport, exportIds, selectedFigures } from '../src/domain/annotation-export';
import { answerRevisionId, previousRevision } from '../src/domain/answer-revisions';
import type { Annotation, DocumentAttachment, SubAnnotation, SubAnnotationFollowUp } from '../src/domain/types';

const file: DocumentAttachment = {
  name:'Study.pdf', kind:'pdf', id:'doc', createdAt:1, size:12, mimeType:'application/pdf',
  pages:[1,2].map(n => ({messageId:'m'+n, versionId:'v'+n, pageNumber:n, text:'First passage. Second passage.'})),
};
const turn = (id: string, extra:Partial<SubAnnotationFollowUp>={}): SubAnnotationFollowUp =>
  ({id,question:'question-'+id,answer:'answer-'+id,createdAt:1,updatedAt:1,...extra});
const child = (id:string, extra:Partial<SubAnnotation>={}): SubAnnotation =>
  ({...turn(id), quotedText:'secret selection', ...extra});
const root = (id:string, extra:Partial<Annotation>={}): Annotation => ({
  ...turn(id),conversationId:'private-conversation-id',messageId:'m1',versionId:'v1',quote:'First passage.',
  anchor:{start:0},status:'answered',color:'#ddd',edited:false,
  context:[{role:'system',content:'internal-prompt'}], requestPreference:'sensitive-preference', ...extra,
});
const full = () => root('initial', {
  answer:'answer-initial\n\n$P(x) = \\frac{1}{2}$',
  subAnnotations:[child('second',{followUps:[turn('follow1'),turn('follow2',{starred:true})]}),
    child('third',{parentSubId:'second',turnIndex:2,starred:true}), child('unselected')],
  followUps:[turn('follow3'),turn('follow4'),turn('erased',{starred:true,removed:true})],
});
const all = (doc:ReturnType<typeof documentExport>, ai=true) =>
  annotationMarkdown(doc,exportIds(doc.choices,'all',new Set()),ai);

test('export scopes the file by page and version, orders by position and skips unrelated or deleted material', () => {
  const doc=documentExport(file,[
    root('last',{versionId:'v2',messageId:'m2'}), root('other',{versionId:'elsewhere'}),
    root('note',{anchor:{start:15},note:'my own note',mode:'note',status:'noted',quote:'Second passage.'}),
    root('removed',{deletedAt:5}),root('draft',{status:'draft'}),root('removedQA',{qaRemoved:true}),full(),
  ]);
  const text=all(doc);
  assert(text.indexOf('question-initial') < text.indexOf('my own note'));
  assert(text.indexOf('my own note') < text.indexOf('question-last'));
  assert(text.includes('第 2 页'));
  assert(text.includes('$P(x) = \\frac{1}{2}$'));
  assert.equal(text.match(/First passage/g)?.length,2);
  assert.doesNotMatch(text,/erased|other|removed|draft|private-conversation|internal-prompt|sensitive-preference/);
  assert(text.indexOf('question-follow1') < text.indexOf('question-follow2'));
  assert(text.indexOf('question-follow2') < text.indexOf('question-third'));
  assert(text.indexOf('question-follow3') < text.indexOf('question-follow4'));
});

test('starred and manual exports are individual, including a child of a follow-up',()=>{
  const doc=documentExport(file,[full()]);
  const ids=exportIds(doc.choices,'starred',new Set());
  assert.deepEqual(ids,new Set(['follow2','third']));
  const text=annotationMarkdown(doc,ids,true);
  assert.match(text,/answer-follow2/);
  assert.match(text,/answer-third/);
  assert.equal(text.match(/★/g)?.length,2);
  assert.doesNotMatch(text,/follow1|initial|unselected|answer-second/);
  const single=annotationMarkdown(doc,exportIds(doc.choices,'manual',new Set(['third','unknown'])),true);
  assert.match(single,/First passage\./);
  assert.doesNotMatch(single,/secret selection|follow2|answer-initial/);
  assert.throws(()=>annotationMarkdown(doc,new Set(),true));
});

test('excluding AI keeps personal notes, questions and follow-ups but masks selections from AI answers',()=>{
  const doc=documentExport(file,[full(),root('ink',{mode:'note',status:'noted',note:'handwritten text'})]);
  const text=all(doc,false);
  assert.match(text,/handwritten text/);
  assert.match(text,/question-initial/);
  assert.match(text,/question-third/);
  assert.match(text,/question-follow4/);
  assert.doesNotMatch(text,/secret selection|AI 回答|answer-|\\frac|context/);
});

test('a replaced answer is opt-in and cannot inherit the current star or impersonate the parent',()=>{
  const r=root('old',{starred:true});
  r.answerRevisions=previousRevision(r,'new answer');
  const revision=answerRevisionId('answer',r.question,r.answer);
  r.subAnnotations=[child('bound',{parentRevisionId:revision, parentAnswerHash:r.answerRevisions![0].hash})];
  r.answer='new answer';
  const doc=documentExport(file,[r]);
  const text=all(doc);
  assert.match(text,/基于历史版本/);
  assert.doesNotMatch(text,/answer-old|secret selection/);
  assert.deepEqual([...exportIds(doc.choices,'starred',new Set())],['old']);
  const prior=doc.choices.find(c=>c.revision)!;
  const earlier=annotationMarkdown(doc,new Set([prior.id,'bound']),true);
  assert.match(earlier,/answer-old/);
  assert.match(earlier,/secret selection/);
  assert.doesNotMatch(earlier,/new answer|★/);
  assert.doesNotMatch(annotationMarkdown(doc,new Set([prior.id,'bound']),false),/secret selection|answer-old/);
});

test('figure exports identify the selected region without attaching stored image data',()=>{
  const a=root('fig',{figure:{documentId:'doc',pageNumber:1,rect:{x:.25,y:.125,width:.5,height:.3},strokes:[]}});
  const text=all(documentExport(file,[a]));
  assert.match(text,/x 25% · y 12.5% · 50% × 30%/);
  assert.equal(documentExport({...file,id:'elsewhere'},[a]).choices.length,0);
});

test('only checked screenshot branches attach crops, once per root, with no links in clipboard Markdown', () => {
  const image = { documentId:'doc', pageNumber:1, rect:{x:.25,y:.125,width:.5,height:.3}, strokes:[] };
  const doc = documentExport(file, [{...full(),figure:image},root('else',{figure:{...image,rect:{...image.rect,x:.3}}})]);
  const selected = exportIds(doc.choices, 'starred', new Set());
  assert.deepEqual([...selectedFigures(doc.choices, selected).keys()], ['initial']);
  assert.equal(selectedFigures(doc.choices, new Set()).size, 0);
  const names = new Map([['initial','figure-001.png'],['else','figure-002.png']]);
  const text = annotationMarkdown(doc,selected,false,names);
  assert.equal(text.split('](figure-001.png)').length, 2);
  assert.doesNotMatch(text,/figure-002|answer-initial|question-else|answer-third/);
  assert.doesNotMatch(annotationMarkdown(doc,selected,true),/figure-00|data:image/);
});

test('export file names cannot carry a source path or a reserved device',()=>{
  assert.equal(annotationFileStem('D:\\private\\book.PDF'),'book');
  assert.equal(annotationFileStem('../../CON.pdf'),'_CON');
  assert.equal(annotationFileStem('/tmp/<a>?.pdf'),'_a__');
  assert(Buffer.byteLength(annotationFileStem('文'.repeat(300)+'.pdf'))<=160);
  assert.equal(annotationFileStem('...pdf'),'Document');
});
