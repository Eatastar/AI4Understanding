import assert from 'node:assert/strict';
import test from 'node:test';
import { findPastedProject, pastedProject, isPastedText } from '../src/domain/pasted-text';
import { selectDocumentPassages } from '../src/domain/document-context';
import { parseReading, readingRuns, type ReadingNode } from '../src/domain/reading-markdown';
import { createConversation, validateImport } from '../src/domain/workspace';
import { createProjectChat } from '../src/domain/projects';
import { readerPosition } from '../src/domain/reader';
import { validTranslationShortcut } from '../src/domain/translation';
import { previewWikiFormula } from '../src/knowledge/wiki-formula';
import type { Workspace } from '../src/domain/types';

const empty = (): Workspace => {
  const chat = createConversation('Previous');
  return {schemaVersion:1,conversations:[chat],activeConversationId:chat.id};
};
test('paste has one immutable material, independent project & threads, no fake turns', () => {
  const raw = '  # A\r\n\r\n  中文 **bold** $a$  \r\n';
  const old = empty(), entry = pastedProject(raw,'A','Chat');
  const state = validateImport(createProjectChat(entry.apply(old),entry.project.id));
  assert.equal(old.conversations.length,1);
  assert.equal(state.conversations.filter(c=>c.projectId===entry.project.id).length,2);
  assert.equal(state.conversations.flatMap(c=>c.documents ?? []).length,1);
  assert.equal(state.conversations.flatMap(c=>c.messages).length,0);
  assert.equal(new TextDecoder().decode(entry.file.bytes),raw);
  const match = findPastedProject(state,raw)!;
  assert.equal(match.document.pages[0].text,raw);
  assert.equal(match.project.id,entry.project.id);
  assert.ok(!findPastedProject(state,raw+'!'));
  assert.ok(!isPastedText({...match.document,mimeType:'text/plain'}));
  match.project.deletedAt=Date.now();
  assert.ok(!findPastedProject(state,raw));
  assert.throws(()=>pastedProject('\t\n','X','Chat'));
  assert.throws(()=>pastedProject('x'.repeat(1_000_001),'X','Chat'));
});
test('title follows first real Markdown heading, falls back to meaningful prose',()=>{
  const d=parseReading('Teaser.\r\n\r\n~~~js\r\n# ignored\r\n~~~\r\n\r\n## **纠缠** and *entropy*\r\n\r\n### Next');
  assert.equal(d.title,'纠缠 and entropy');
  assert.equal(d.outline.length,2);
  assert.ok(d.raw.slice(Number(d.outline[1].key)).startsWith('### Next'));
  assert.equal(parseReading('---\n\n**普通文字** and [links](https://example.org)\n\nOther').title,'普通文字 and links');
  assert.equal(parseReading('纯中文').title,'纯中文');
  assert.equal(parseReading('No markup.').title,'No markup.');
});
test('currency, code, escaped symbols, all four math delimiters and table pipes',()=>{
  const raw = '中文 $5 and $10; \\$120. `$code$`. $x$ \\(a_1\\) \\[a=b\\] $$x^2$$\n\n~~~js\nlet x="$x$";\n~~~\n\n| A | B |\n|---|---|\n|a|$|v\\rangle$|';
  const doc=parseReading(raw);
  assert.deepEqual([...doc.formulas.values()].map(f=>f.value),['x','a_1','a=b','x^2','|v\\rangle']);
  assert.equal(doc.root.children?.at(-1)?.children?.at(-1)?.children?.length,2);
});
test('TeX environments stay intact and errors are local',()=>{
  for(const name of ['aligned','cases','matrix','pmatrix','bmatrix']) {
    const latex='\\begin{'+name+'}a&b\\\\c&d\\end{'+name+'}';
    const doc=parseReading(latex);
    assert.equal(doc.formulas.get(0)?.value,latex);
    assert.ok('html' in previewWikiFormula(latex,true,true));
  }
  assert.ok('error' in previewWikiFormula('\\unknownCommandX{a}',false,true));
  const doc=parseReading('$\\unknownCommandX{a}$ then $\\int_0^1 x^2\\,dx$ and \\(unfinished');
  assert.equal(doc.formulas.size,2);
  const last = doc.root.children!.at(-1)!.children!.at(-1)!;
  assert.ok(readingRuns(last,doc).map(r=>r.value).join('').includes('\\(unfinished'));
  assert.ok(!JSON.stringify(previewWikiFormula('\\href{javascript:bad}{x}',false,true)).includes('href='));
});
test('source positions stay exact across repeated TeX, escapes, CRLF, list indentation and Unicode',()=>{
  const raw='**α** &amp; \\*literal\\* 前 $x$。\r\n\r\n> 一\r\n> 同一个 $x$。\r\n\r\n- 😀 第二个 \\(x\\)';
  const d=parseReading(raw);
  const spans:number[]=[];
  const walk=(node:ReadingNode)=>{
    if (node.type==='text') for(const r of readingRuns(node,d)){
      if (r.display!==undefined) spans.push(r.start);
      else if(r.end-r.start===r.value.length) assert.equal(raw.slice(r.start,r.end),r.value);
    }
    node.children?.forEach(walk);
  };
  walk(d.root);
  assert.deepEqual(spans,[raw.indexOf('$'),raw.lastIndexOf('$x$'),raw.indexOf('\\(')]);
});
test('single-page relevant context reaches a late marker instead of filling with the first page',()=>{
  const text='ordinary words and a paragraph.\n'.repeat(5000)+' LateUniqueMarker $z$';
  const {document:d}=pastedProject(text,'Long','Chat');
  const options={query:'LateUniqueMarker',location:{documentId:d.id,pageNumber:1}};
  const result=selectDocumentPassages(d,options);
  assert.ok(result.characters<=24000 && result.passages.some(p=>p.text.includes('LateUniqueMarker')));
  const p=d.pages[0];
  const focused=selectDocumentPassages(d,{annotation:{messageId:p.messageId,versionId:p.versionId,quote:'ordinary',anchor:{sourceStart:text.lastIndexOf('ordinary')}}},4000);
  assert.ok(focused.passages.some(p=>p.text.includes('LateUniqueMarker')));
});
test('offset bookmarks are bounded and do not change PDF data',()=>{
  const v={sourceOffset:46128,sourceY:89,scrollY:.7};
  assert.equal(readerPosition(v,1,'text').sourceOffset,v.sourceOffset);
  assert.ok(!('sourceOffset' in readerPosition(v,1,'pdf')));
  for(const ctrl of [true,false])assert.ok(!validTranslationShortcut({code:'KeyV',ctrl,alt:true,meta:!ctrl,shift:false}));
});
