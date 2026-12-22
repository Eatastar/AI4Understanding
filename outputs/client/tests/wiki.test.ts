import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSchema, type JSONContent } from '@tiptap/core';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { history, undo, redo } from '@tiptap/pm/history';
import type { EditorView } from '@tiptap/pm/view';
import { wikiCitationFooter } from '../src/knowledge/wiki-citation-footer';
import { wikiEditorExtensions } from '../src/knowledge/wiki-editor';
import { cardReference, citationDisplayNames, legacyReaderReferences, referencesForEntry } from '../src/knowledge/legacy-reader-adapter';
import { changesCitations, citedReferences, sourceCitation, wikiHeadings, wikiText } from '../src/knowledge/wiki-document';
import { previewWikiFormula } from '../src/knowledge/wiki-formula';
import { relatedWikiMaterials } from '../src/knowledge/wiki-related';
import { selectedWikiMaterial, selectWikiReference } from '../src/knowledge/legacy-reader-adapter';
import { answerRevisionId } from '../src/domain/answer-revisions';
import { contentHash } from '../src/domain/context-pool';
import { exchangeMaterial, selectedReferenceMarkdown, wikiInstructionSources, wikiRequestReferences, type WikiSourceDocument } from '../src/knowledge/annotation-materials';
import { insertWikiMarkdown, wikiMarkdownContent } from '../src/knowledge/wiki-markdown';
import { clampReferenceFrame, referenceFraction, referenceFrame, referencePanelStyle } from '../src/knowledge/reference-preferences';
import type { WikiDraft, WikiRepository } from '../src/knowledge/wiki-types';
import type { Annotation, Conversation, Workspace } from '../src/domain/types';

const { createWikiStore } = createRequire(import.meta.url)('../server/storage/wiki-store.cjs') as {
  createWikiStore(options: { directory: string; io?: typeof fs; now?: () => number }): WikiRepository & {
    snapshotWithCards(readCards: () => Promise<{ cards: never[]; recovered: false }>): ReturnType<NonNullable<WikiRepository['snapshotWithCards']>>;
  };
};
const paragraph = (value: string, id = 'first'): JSONContent => ({ type: 'paragraph', attrs: { blockId: id }, content: [{ type: 'text', text: value }] });
const document = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
test('external AI copy excludes unselected references and internal ancestors even when the panel preview has both', () => {
  const item = {id:'sub', kind:'annotation' as const, title:'title', content:'private ancestor\nquestion\nanswer',
    exchange:{text:'question\nanswer',ancestors:['private ancestor']},sourceTitle:'D:\\private\\Paper.pdf',
    sourceId:'private-id',createdAt:0,linkedPageIds:[],locator:{page:3,quote:'excerpt',documentId:'private-document'}};
  const text = selectedReferenceMarkdown([item,{...item,id:'other',exchange:undefined,content:'not checked'}],new Set(['sub']));
  assert.match(text,/Paper.pdf · p. 3\n\n> excerpt\n\nquestion\nanswer/);
  assert.doesNotMatch(text,/private|not checked/);
  assert.equal(selectedReferenceMarkdown([item],new Set()), '');
});

test('import inserts separate editable blocks after selected text, without overwriting it, in one undo step', () => {
  const schema = getSchema(wikiEditorExtensions(() => {}));
  const original = schema.nodeFromJSON(document(paragraph('start'),paragraph('end','last')));
  let state = EditorState.create({schema, doc:original, selection:TextSelection.create(original,1,6),plugins:[history()]});
  const dispatch = (tr: Transaction) => { state=state.apply(tr); };
  const view={get state(){return state;},editable:true,dispatch} as EditorView;
  assert.deepEqual(insertWikiMarkdown(view, '# Heading\n\nFormula $a^2$\n\n$$\nb^2\n$$',false,'file.md'), {title:''});
  assert.equal(state.doc.firstChild?.textContent, 'start');
  assert.equal(state.doc.lastChild?.textContent, 'end');
  assert.equal(state.doc.child(1).type.name,'heading');
  assert.equal(state.doc.child(2).lastChild?.type.name,'inlineMath');
  assert.equal(state.doc.child(3).type.name,'blockMath');
  const added = state.doc;
  assert(undo(state, dispatch)); assert(state.doc.eq(original));
  assert(redo(state, dispatch)); assert(state.doc.eq(added));
  for (const invalid of ['  ', '\0bad', 'a'.repeat(2_000_001)]) {
    assert.equal(insertWikiMarkdown(view,invalid,false),undefined);
    assert(state.doc.eq(added));
  }
  state=EditorState.create({schema});
  assert.deepEqual(insertWikiMarkdown(view, '\uFEFF# A title\n\nContent', true, 'other.md'),{title:'A title'});
  assert.equal(state.doc.textContent,'Content');
  state=EditorState.create({schema});
  assert.deepEqual(insertWikiMarkdown(view, 'Plain text', true, 'other.markdown'),{title:'other'});
});
test('citation name updates follow insert, multi-step replacement and deletion, not adjacent typing', () => {
  const schema = getSchema(wikiEditorExtensions(() => {}));
  const state = EditorState.create({ schema });
  const citation = schema.nodes.sourceCite.create({ refId:'id', label:'paper' });
  const insert = state.tr.insertText('word',1).insert(5,citation);
  assert.equal(changesCitations(insert),true);
  const next = state.apply(insert);
  assert.equal(changesCitations(next.tr.insertText('a',5)),false);
  assert.equal(changesCitations(next.tr.delete(5,6)),true);
  assert.equal(changesCitations(next.tr.insertText('x',1).insertText('y',6,7)),true);
});

test('reading groups only trailing citation nodes and keeps legacy source order, snapshots and document positions', () => {
  const schema = getSchema(wikiEditorExtensions(() => {}));
  const text = (value: string) => ({ type: 'text', text: value });
  const cite = (label: string) => ({ type: 'sourceCite', attrs: { refId: label, label, sourceId: 'paper',
    snapshot: 'saved ' + label, locator: { documentId: 'paper', page: 2 } } });
  const doc = schema.nodeFromJSON(document(
    {type:'paragraph',content:[text('First '),cite('inline'),text(' then '),{type:'inlineMath',attrs:{latex:'x'}},text(' end.'),cite('A'),text(' '),cite('B')]},
    {type:'paragraph',content:[{type:'hardBreak'},cite('A')]}, {type:'paragraph'}));
  const original = doc.toJSON();
  const footer = wikiCitationFooter(doc);
  assert.deepEqual(footer.citations.map(c => c.label), ['A','B','A']);
  assert.equal(footer.citations[0].snapshot, 'saved A');
  const masks = footer.decorations.find();
  doc.descendants((node,pos) => {
    if (node.type.name === 'sourceCite' || node.type.name === 'inlineMath') {
      const hidden = masks.some(range => range.from <= pos && range.to >= pos + node.nodeSize);
      assert.equal(hidden, node.type.name === 'sourceCite' && node.attrs.label !== 'inline');
    }
  });
  assert.deepEqual(doc.toJSON(), original);
  const mixed = schema.nodeFromJSON(document({type:'paragraph',content:[cite('in prose'),text(' follows')]}));
  assert.equal(wikiCitationFooter(mixed).citations.length, 0);
  assert.equal(wikiCitationFooter(mixed).decorations.find().length, 0);
  const lone = schema.nodeFromJSON(document({type:'paragraph', content:[cite('only')]}));
  assert.equal(wikiCitationFooter(lone).citations[0].label,'only');
});

const draft = (title: string, body: JSONContent, note = ''): WikiDraft => ({ title, domains: ['Analysis', 'Methods'], body, ...(note ? { personalUnderstanding: note } : {}) });

test('the wiki checks invalid sum limits and previews corrected zeta formulas in both math modes', () => {
  const invalid = previewWikiFormula('\\zeta(s)=\\sum_{n=1}^\\inf \\frac{1}{n^s}', true);
  assert.ok('error' in invalid);
  assert.equal(invalid.infinityHint, true);
  assert.match(invalid.error, /as superscript/);

  const zeta = '\\zeta(s)=\\sum_{n=1}^{\\infty}\\frac{1}{n^s},\\quad \\operatorname{Re}(s)>1';
  for (const displayMode of [false, true]) {
    const formula = previewWikiFormula(zeta, displayMode);
    assert.ok('html' in formula);
    assert.match(formula.html, /∞/u);
    assert.equal(formula.html.includes('class="katex-display"'), displayMode);
  }
  const infimum = previewWikiFormula('\\inf_{x\\in A} f(x)', false);
  assert.ok('html' in infimum, 'A legitimate infimum should render as written.');
});

test('pasted Markdown becomes editable wiki blocks with both kinds of TeX delimiters', () => {
  const source = [
    '## 黎曼 ζ 函数', String.raw`行内 **定义** $s$ 和 \(\operatorname{Re}(s)\)。`, '',
    String.raw`$$\zeta(s)=\sum_{n=1}^{\infty}\frac{1}{n^s}$$`, '',
    '1. 开始', '   \\[', '   \\frac{1}{n^s}', '   \\]', '2. 继续', '',
    String.raw`$$\begin{aligned}`, String.raw`a&=b\\`, String.raw`\end{aligned}$$`, '',
    '> 上式取 $s=2$。', '', '| 条件 | 数值 |', '| --- | --- |', '| 收敛 | $2$ |',
  ].join('\n');
  const body = wikiMarkdownContent(source);
  assert.deepEqual(body?.content?.map(block => block.type), [
    'heading', 'paragraph', 'blockMath', 'orderedList', 'blockMath', 'blockquote', 'paragraph', 'paragraph',
  ]);
  const [, prose, zeta, list, aligned, quote, , tableRow] = body!.content!;
  assert.deepEqual(prose.content?.filter(node => node.type === 'inlineMath').map(node => node.attrs?.latex), ['s', '\\operatorname{Re}(s)']);
  assert.ok(prose.content?.some(node => node.text === '定义' && node.marks?.[0].type === 'bold'));
  assert.ok('html' in previewWikiFormula(zeta.attrs?.latex, true));
  assert.equal(list.content?.[0].content?.[1].attrs?.latex, '\\frac{1}{n^s}');
  assert.equal(list.content?.[1].content?.[0].content?.[0].text, '继续');
  assert.equal(aligned.attrs?.latex, '\\begin{aligned}\na&=b\\\\\n\\end{aligned}');
  assert.equal(quote.content?.[0].content?.[1].attrs?.latex, 's=2');
  assert.equal(tableRow.content?.at(-1)?.attrs?.latex, '2');
});

test('pasting math keeps literal code and unfinished formulas and defers ordinary text to normal paste', () => {
  const literalMath = '\\[\\inf_{x\\in A} f(x)\\]';
  const body = wikiMarkdownContent([
    '## 公式示例', '`' + literalMath + '`', '', '- 源码', '  ~~~latex', '  ' + literalMath, '  ~~~',
    '- 渲染 \\(x\\)', '', '$$', 'a = ',
  ].join('\n'));
  const [, prose, list, unfinished] = body!.content!;
  assert.deepEqual(prose.content, [{ type: 'text', text: literalMath, marks: [{ type: 'code' }] }]);
  assert.equal(list.content?.[0].content?.[1].content?.[0].text, literalMath);
  assert.equal(list.content?.[1].content?.[0].content?.at(-1)?.attrs?.latex, 'x');
  assert.equal(unfinished.content?.[0].text, '$$\na = ');
  assert.deepEqual(wikiMarkdownContent('>')?.content?.[0].content, [{ type: 'paragraph', content: [] }]);
  for (const input of ['一般的文本。', '价格 $5 或 $10。', '\\\\(escaped\\\\)', 'unfinished $x']) {
    assert.equal(wikiMarkdownContent(input), undefined, input);
  }
});

test('only the browsing list can isolate an unreadable Wiki head, without promoting old content', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'ai4u-wiki-read-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const repo = createWikiStore({ directory });
  const create = (title: string) => draft(title, document(paragraph(title)));
  const a = await repo.save({ expectedRevision: 0, draft: create('Previous') });
  const b = await repo.save({ expectedRevision: 0, draft: create('Unaffected') });
  const id = a.page.id;
  await repo.save({ id, expectedRevision: 1, draft: create('Latest') });
  const before = await repo.list(), history = await repo.exportHistory();
  const snapshot = () => repo.snapshotWithCards(async () => ({ cards: [], recovered: false }));
  assert.deepEqual((await snapshot()).wiki, history);
  const folder = join(directory, 'pages', id);
  const versions = (await fs.readdir(folder)).sort();
  assert.equal(versions.length, 2);
  for (const [index, file] of versions.entries()) {
    const path = join(folder, file), bytes = await fs.readFile(path);
    await fs.writeFile(path, 'damaged');
    await assert.rejects(repo.exportHistory());
    await assert.rejects(snapshot());
    const available = await repo.list({ allowPartial: true });
    if (index === 0) {
      assert.deepEqual(available, before);
    } else {
      await assert.rejects(repo.list());
      assert.deepEqual(available, { records: [b], unavailable: [{ id, revision: 2 }] });
      assert.deepEqual(await repo.revision({ id, revision: 1 }), a.page);
    }
    await fs.writeFile(path, bytes);
    assert.deepEqual(await repo.list({ allowPartial: true }), before);
    assert.deepEqual(await repo.exportHistory(), history);
  }
});

test('a separate wiki persists formula and anchor data, derives backlinks and records restorative revisions', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'ai4u-wiki-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const cards = join(directory, 'kb');
  await fs.mkdir(cards);
  const legacy = join(cards, 'cards.json');
  await fs.writeFile(legacy, '[{"synthetic":true}]');
  let time = 1800000000000;
  const wikiDir = join(directory, 'wiki_store');
  const repo = createWikiStore({ directory: wikiDir, now: () => time++ });
  const b = await repo.save({ expectedRevision: 0, draft: draft('Limits', document({
    type: 'heading', attrs: { level: 2, blockId: 'definition' }, content: [{ type: 'text', text: 'Definition' }],
  })) });
  const locator = { documentId: 'sample-pdf', page: 3, quote: 'Exact passage', annotationId: 'note-1' };
  const body = document({ type: 'paragraph', attrs: { blockId: 'proof' }, content: [
    { type: 'text', text: 'Compactness ' },
    { type: 'inlineMath', attrs: { latex: 'f(x)', blockId: 'inline-formula' } },
    { type: 'wikiLink', attrs: { label: 'Limits', pageId: b.page.id, toBlockId: 'definition', relation: 'depends_on', blockId: 'link-1' } },
    { type: 'sourceCite', attrs: { refId: 'passage', label: 'Synthetic · p. 3', sourceId: 'sample-pdf', locator } },
  ] }, { type: 'blockMath', attrs: { latex: '\\sum_n a_n', blockId: 'sum' } });
  const a = await repo.save({ expectedRevision: 0, draft: draft('Compactness', body, 'My note.\n\nSecond paragraph.') });
  const restarted = createWikiStore({ directory: wikiDir, now: () => time++ });
  const indexed = await restarted.list();
  assert.deepEqual(indexed.find(item => item.page.id === a.page.id), a);
  assert.deepEqual(a.page.body, body);
  assert.deepEqual(a.links, [{
    id: a.page.id + ':link-1', fromPageId: a.page.id, fromBlockId: 'proof', toPageId: b.page.id, toBlockId: 'definition',
    relation: 'depends_on', source: 'user', status: 'accepted',
  }]);
  assert.deepEqual(wikiHeadings(b.page.body), [{ id: 'definition', label: 'Definition' }]);
  assert.match(wikiText(a.page.body), /Compactness f\(x\) Limits Synthetic/);
  assert.deepEqual([...citedReferences(a.page.body).sources], ['sample-pdf']);

  const next = await restarted.save({ id: a.page.id, expectedRevision: 1, draft: draft('Updated', document(paragraph('Updated proof.'))) });
  assert.equal(next.page.revision, 2);
  const restored = await restarted.restore({ id: a.page.id, revision: 1, expectedRevision: 2 });
  assert.equal(restored.page.revision, 3);
  assert.deepEqual(restored.links, a.links);
  assert.equal(restored.page.personalUnderstanding, a.page.personalUnderstanding);
  assert.deepEqual((await restarted.history(a.page.id)).map(entry => entry.revision), [3, 2, 1]);
  assert.deepEqual((await restarted.revision({ id: a.page.id, revision: 2 })).body, next.page.body);
  assert.equal(await fs.readFile(legacy, 'utf8'), '[{"synthetic":true}]');
});

test('backup history merges without replacing local edits and a repeated import preserves links', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'ai4u-wiki-merge-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = createWikiStore({ directory: join(dir, 'source') });
  const target = createWikiStore({ directory: join(dir, 'target') });
  const original = await source.save({ expectedRevision: 0, draft: draft('Original', document(paragraph('A'))) });
  await target.importHistory(await source.exportHistory());
  await target.save({ id: original.page.id, expectedRevision: 1, draft: draft('Local edit', document(paragraph('B'))) });
  await source.save({ id: original.page.id, expectedRevision: 1, draft: draft('Imported edit', document(paragraph('C'))) });
  await source.save({ expectedRevision: 0, draft: draft('Linked entry', document({
    type: 'paragraph', content: [{ type: 'wikiLink', attrs: { label: 'Imported edit', pageId: original.page.id, relation: 'related' } }],
  })) });
  const history = await source.exportHistory();
  const invalid = history.map(page => page.revision === 2 ? { ...page, revision: 3 } : page);
  await assert.rejects(target.importHistory(invalid));
  assert.equal((await target.list()).length, 1);
  assert.equal(await target.importHistory(history), 2);
  assert.equal(await target.importHistory(history), 0);
  const result = await target.list();
  assert.equal(result.length, 3);
  assert.equal(result.find(item => item.page.id === original.page.id)?.page.title, 'Local edit');
  const imported = result.find(item => item.page.title === 'Imported edit')!;
  assert.deepEqual((await target.history(imported.page.id)).map(page => page.revision), [2, 1]);
  assert.equal(result.find(item => item.page.title === 'Linked entry')?.links[0]?.toPageId, imported.page.id);
});

test('wiki serializes competing saves and a failed publish leaves the latest revision readable', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'ai4u-wiki-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let fail = false;
  const io = { ...fs, rename: async (from: string, to: string) => { if (fail) throw new Error('simulated disk error'); await fs.rename(from, to); } } as typeof fs;
  const repo = createWikiStore({ directory, io });
  const created = await repo.save({ expectedRevision: 0, draft: draft('Initial', document(paragraph('Original'))) });
  const request = { id: created.page.id, expectedRevision: 1, draft: draft('Edit', document(paragraph('One editor'))) };
  const [first, second] = await Promise.allSettled([repo.save(request), repo.save(request)]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.match(String(second.status === 'rejected' && second.reason), /已有更新/);
  fail = true;
  await assert.rejects(repo.save({ ...request, expectedRevision: 2 }), /disk error/);
  assert.deepEqual((await repo.history(created.page.id)).map(item => item.revision), [2, 1]);
  assert.equal((await repo.list())[0].page.body.content?.[0].content?.[0].text, 'One editor');
});

test('the reader adapter maps real legacy anchors, notes, AI and web records without mutating them', () => {
  const root: Annotation = {
    id: 'note', conversationId: 'project', messageId: 'page', versionId: 'text',
    quote: 'PDF exact words', anchor: { selectors: [{ start: 0, end: 15, quote: 'PDF exact words' }] },
    color: '#f3cf67', question: 'How?', answer: 'A real saved answer', status: 'answered', edited: false, createdAt: 4, updatedAt: 6,
    subAnnotations: [
      { id: 'note-child', quotedText: 'words', question: '', answer: '', note: 'My personal note.', createdAt: 5, updatedAt: 5 },
      { id: 'qa-child', quotedText: 'answer', question: 'Why?', answer: 'A follow-up answer.', createdAt: 6, updatedAt: 7 },
    ],
  };
  const project: Conversation = {
    id: 'project', title: 'Synthetic project', createdAt: 1, updatedAt: 7, messages: [], annotations: [root], isProject: true,
    documents: [{ id: 'pdf', name: 'Synthetic.pdf', kind: 'pdf', mimeType: 'application/pdf', size: 40, createdAt: 2,
      pages: [{ pageNumber: 1, text: 'PDF exact words in their full context.', messageId: 'page', versionId: 'text' }] }],
    inquiry: { sources: [{ id: 'survey', title: 'Synthetic web source', provider: 'Model web search', evidence: 'snippet', excerpt: 'Full stored web excerpt.', webUrl: 'https://example.org/source' }] },
  };
  const workspace: Workspace = { schemaVersion: 1, activeConversationId: project.id, conversations: [project] };
  const before = JSON.stringify(workspace);
  const items = legacyReaderReferences(workspace, [], []);
  const exact = items.find(item => item.kind === 'pdf_excerpt' && item.locator?.annotationId);
  assert.equal(exact?.content, root.quote);
  assert.deepEqual(exact?.locator, { documentId: 'pdf', conversationId: 'project', page: 1, messageId:'page', versionId:'text', annotationId: 'note', quote: root.quote });
  assert.equal(sourceCitation(exact!).locator.quote, root.quote);
  assert.equal(items.find(item => item.locator?.subAnnotationId === 'note-child')?.content, 'My personal note.');
  assert.equal(items.find(item => item.kind === 'ai_inquiry')?.content, 'A follow-up answer.');
  assert.equal(items.find(item => item.kind === 'web_summary')?.locator?.url, 'https://example.org/source');
  assert.deepEqual(legacyReaderReferences(workspace, [], []).map(item => item.id), items.map(item => item.id));
  const selection = { refId: JSON.stringify(['selection','project','page','text',0,'PDF exact']), label: 'Synthetic.pdf · p. 1',
    sourceId: 'pdf', locator: { ...exact!.locator, annotationId: undefined, quote: 'PDF exact', start: 0 } };
  const retired = { id:'saved', title:'Edited card', content:'Edited answer', tags:[], staged:false as const,
    origin:{ type:'qa' as const, locator: exact!.locator }, createdAt:0, updatedAt:1 };
  const card = cardReference(retired);
  const current = referencesForEntry(workspace,[retired],[sourceCitation(card), selection]);
  assert.deepEqual(current.map(item=>item.id), [card.id, selection.refId]);
  assert.equal(current[0].content, 'Edited answer');
  assert.deepEqual(sourceCitation(current[0]).locator, exact?.locator);
  assert.equal(current[1].content, 'PDF exact');
  assert.equal(current[1].title, 'PDF exact');
  assert.equal(sourceCitation(current[1]).label, selection.label);
  assert.equal(JSON.stringify(workspace), before);
});

test('sparse Wiki references use natural height until an explicit resize, including after moving', () => {
  const viewport = { width: 1280, height: 820 };
  const initial = referenceFrame(undefined, viewport);
  const natural = referencePanelStyle(initial, viewport, true);
  assert.ok('maxHeight' in natural && !('height' in natural));
  assert.ok(natural.maxHeight <= viewport.height / 2);
  const moved = { ...initial, top: 620, height: 108 };
  const limit = referencePanelStyle(moved, viewport, true);
  assert.ok('maxHeight' in limit && limit.top + limit.maxHeight <= viewport.height - 8);
  const manual = { ...initial, height: 485 };
  assert.deepEqual(referencePanelStyle(manual, viewport, false), manual);
});

test('reference panel geometry stays within resized windows and can be restored from fractions', () => {
  const view = { width: 1200, height: 800 };
  const original = clampReferenceFrame({ left: 740, top: 150, width: 340, height: 420 }, view);
  const stored = referenceFraction(original, view);
  const recovered = referenceFrame(stored, view);
  assert.ok(Math.abs(recovered.left - original.left) < 1 && Math.abs(recovered.width - original.width) < 1);
  for (const size of [{ width: 460, height: 350 }, { width: 210, height: 120 }]) {
    const frame = referenceFrame(stored, size);
    assert.ok(frame.left >= 8 && frame.top >= 8 && frame.left + frame.width <= size.width - 8 && frame.top + frame.height <= size.height - 8);
  }
});

test('Wiki instructions resolve requested pages, equations and bounded sections from the supplied document', () => {
  const texts=['1 Introduction\nSee equation (2.1)', '2 Balance\nBlue beams\nF = kx    (2.1)', 'continued here\n3 Results\nUnrelated result'];
  const source:WikiSourceDocument={ownerId:'owner',allowFull:false,file:{id:'paper',name:'lab.pdf',kind:'pdf',mimeType:'application/pdf',size:1,createdAt:1,
    pages:texts.map((text,i)=>({pageNumber:i+1,text,messageId:'m'+i,versionId:'v'+i}))}};
  const resolve=(text:string)=>wikiInstructionSources(text,[source]);
  assert.deepEqual(resolve('结合公式 (2.1) 改写选区').materials.map(x=>x.locator?.page),[2]);
  const section=resolve('参考第二节');
  assert.deepEqual(section.missing,[]);
  assert.deepEqual(section.materials.map(x=>x.content),[texts[1],'continued here']);
  assert.deepEqual(resolve('参考第1、3页，以及原文中的“Blue beams”').materials.map(x=>x.locator?.page),[1,3,2]);
  assert.deepEqual(resolve('结合自己的理解，调整逻辑顺序').missing,[]);
  assert.deepEqual(resolve('不要参考第2页').materials,[]);
  assert.deepEqual(resolve('参考第二页').materials.map(x=>x.content),[texts[1]]);
  assert.equal(resolve('参考公式 (9)').missing.length,1);
  assert.equal(resolve('参照第99页').materials.length,0);
  assert.equal(resolve('根据论文全文重新组织').missing.length,1);
  assert.equal(wikiInstructionSources('参考全文',[{...source,allowFull:true}]).materials.length,3);
  const ambiguous=wikiInstructionSources('参考第2页',[source,{...source,file:{...source.file,id:'other',name:'copy.pdf'}}]);
  assert.equal(ambiguous.materials.length,0);
  assert.equal(ambiguous.suggestions.length,2);
  assert.equal(wikiInstructionSources('参考第1页',[]).missing.length,1);
});

test('related material uses exact paper anchors, adjacent text, and the answer version selected by a child', () => {
  const old='Bound answer before the edit';
  const child={id:'child',question:'Why?',answer:'Child response',quotedText:'Bound',parentAnswerHash:contentHash(old),
    parentRevisionId:answerRevisionId('answer','Initial?',old),createdAt:4,updatedAt:5};
  const root:Annotation={id:'note',conversationId:'owner',messageId:'p2',versionId:'v2',quote:'Main paragraph.',
    anchor:{sourceStart:0},question:'Revised?',answer:'Other version sentinel',edited:true,createdAt:1,updatedAt:2,color:'#ff0',status:'answered',
    answerRevisions:[{kind:'answer',question:'Initial?',answer:old,hash:contentHash(old)}],
    subAnnotations:[child,{...child,id:'sibling',answer:'Same version sibling'}, {...child,id:'different',parentAnswerHash:contentHash('Other version sentinel'),parentRevisionId:answerRevisionId('answer','Revised?','Other version sentinel'),answer:'Other branch sentinel'},
      {...child,id:'grandchild',parentSubId:'child',parentAnswerHash:contentHash(child.answer),parentRevisionId:answerRevisionId('answer',child.question,child.answer),answer:'Grandchild answer'}]};
  const texts=['Earlier paragraph.\n\nImmediately before.', 'Main paragraph.\n\nNext paragraph.\n\nFurther paragraph.\n\nOutside paragraph.'];
  const owner:Conversation={id:'owner',title:'Synthetic study',messages:[],createdAt:1,updatedAt:2,annotations:[root,
    {...root,id:'near',question:'Nearby?',answer:'Adjacent annotation sentinel',quote:'Next paragraph.',anchor:{},subAnnotations:[]},
    {...root,id:'far',question:'Far?',quote:'Outside paragraph.',anchor:{},subAnnotations:[]}],
    documents:[{id:'file',name:'paper.pdf',createdAt:1,size:1,mimeType:'application/pdf',kind:'pdf',
      pages:texts.map((text,i)=>({text,pageNumber:i+1,messageId:'p'+(i+1),versionId:'v'+(i+1)}))}]};
  const workspace:Workspace={schemaVersion:1,activeConversationId:owner.id,conversations:[owner]};
  const material=selectedWikiMaterial(owner,'p2','v2',undefined,root,'child',null)!;
  assert(material.content.includes(old));assert(!material.content.includes(root.answer));
  const result=relatedWikiMaterials(workspace,[material,material]);
  const group=(name:string)=>result.groups.find(g=>g.group===name)!.items;
  assert.deepEqual(group('origins').map(i=>i.id),[material.id]);
  assert.deepEqual(group('text').map(i=>i.content).sort(),['Main paragraph.','Immediately before.','Next paragraph.'].sort());
  assert(group('family').some(i=>i.content.includes(old)));
  const parent=group('family').find(i=>i.title==='Initial?')!;
  const sibling=group('family').find(i=>i.content.includes('Same version sibling'))!;
  assert.equal(parent.locator?.answerRevisionId,child.parentRevisionId);
  const [manual]=referencesForEntry(workspace,[],[sourceCitation(parent)]);
  assert.equal(manual.content,parent.content);
  assert.equal(manual.locator?.answerRevisionId,child.parentRevisionId);
  const batch=wikiRequestReferences([material,sibling,parent]);
  const wire=batch.map(i=>i.text).join('\n\n');
  assert.equal(wire.split(old).length-1,1);
  assert.equal(batch.flatMap(row=>row.context ?? []).filter(part=>part===root.quote).length,1);
  assert(batch[0].text.includes(child.answer) && batch[1].text.includes('Same version sibling') && batch[2].text.includes(old));
  assert(!wire.includes(root.answer) && !wire.includes('Adjacent annotation sentinel'));
  assert.equal(batch[0].path?.at(-1)?.parentVersion,batch[2].version);
  assert.equal(batch[0].path?.at(-1)?.parent,batch[2].node);
  assert.equal(batch[0].root,batch[2].root);
  assert(!JSON.stringify(batch).includes(child.parentRevisionId!));
  assert(group('family').some(i=>i.content.includes('Grandchild answer')));
  assert(!JSON.stringify(group('family')).includes('Other branch sentinel'));
  assert(group('nearby').some(i=>i.content.includes('Adjacent annotation sentinel')));
  assert(!JSON.stringify(group('nearby')).includes('Far?'));
  assert(result.canBefore && result.canAfter);
  assert(relatedWikiMaterials(workspace,[material],2,2).groups.some(g=>g.items.some(i=>i.content==='Further paragraph.')));
  const simple=legacyReaderReferences(workspace,[],[]).find(i=>i.locator?.subAnnotationId==='child')!;
  assert.equal(selectWikiReference(workspace,simple).id,material.id);
});

test('same-page source names use the bound question, even after a child follow-up is rewritten', () => {
  const old = {kind:'answer' as const,question:'Original turn?',answer:'Original',hash:contentHash('Original')};
  const child = {id:'child',quotedText:'word',question:'Child?',answer:'Reply',createdAt:1,updatedAt:1,
    followUps:[{id:'turn',question:'Changed?',answer:'Changed',answerRevisions:[old],createdAt:1,updatedAt:2}]};
  const root:Annotation={id:'root',conversationId:'owner',messageId:'page',versionId:'v',quote:'Passage.',
    anchor:{sourceStart:0},question:'Root?',answer:'Answer',edited:false,createdAt:1,updatedAt:2,color:'#ff0',status:'answered',subAnnotations:[child]};
  const owner:Conversation={id:'owner',title:'Paper',messages:[],createdAt:1,updatedAt:2,annotations:[root]};
  const ws:Workspace={schemaVersion:1,activeConversationId:owner.id,conversations:[owner]};
  const label='Paper.pdf · p. 1';
  const base={sourceId:'file',label,locator:{annotationId:'root',conversationId:'owner',page:1}};
  const a={...base,refId:JSON.stringify(['annotation','root'])};
  const b={...base,refId:JSON.stringify(['follow-up','child','turn','hash']),snapshot:'Root?\nAnswer\n\nOriginal turn?\nOriginal',
    locator:{...base.locator,subAnnotationId:'child',answerRevisionId:answerRevisionId('answer',old.question,old.answer)}};
  const before=JSON.stringify([ws,a,b]);
  assert.equal(citationDisplayNames(ws,[a]).size,0);
  const names=citationDisplayNames(ws,[a,b]);
  assert.equal(names.get(a.refId)?.short,label+' · Root?');
  assert.equal(names.get(b.refId)?.full,label+' · Original turn?');
  const missing={...b,locator:{...b.locator,answerRevisionId:'unknown'}};
  assert.equal(citationDisplayNames(ws,[a,missing]).get(b.refId)?.short,label+' · #2');
  assert.equal(JSON.stringify([ws,a,b]),before);
});

test('Wiki expands each selected answer revision independently and keeps superseded turn text pinned', () => {
  const old = { kind:'answer' as const, question:'Root?', answer:'First root', hash:contentHash('First root') };
  const previous = { kind:'answer' as const, question:'First?', answer:'Unedited turn', hash:contentHash('Unedited turn') };
  const original = answerRevisionId('answer',old.question,old.answer), latest=answerRevisionId('answer','Root?','Revised root');
  const turn = (id:string, parentRevisionId:string) => ({id, parentRevisionId, priorTurn:0, question:id+'?', answer:id+' reply', createdAt:2,updatedAt:3});
  const root:Annotation={id:'note',conversationId:'owner',messageId:'page',versionId:'v',quote:'Passage.',
    anchor:{sourceStart:0},question:'Root?',answer:'Revised root',edited:true,createdAt:1,updatedAt:2,color:'#ff0',status:'answered',
    answerRevisions:[old],followUps:[
      {...turn('first',original),question:'First?',answer:'Edited turn',answerRevisions:[previous]},
      {...turn('second',original),priorTurn:1,priorRevision:answerRevisionId('answer',previous.question,previous.answer)},
      turn('other-old',original),turn('latest',latest),turn('other-new',latest),
      {...turn('removed',original),removed:true},
    ]};
  const file={id:'file',name:'Paper.pdf',createdAt:1,size:1,mimeType:'application/pdf',kind:'pdf' as const,
    pages:[{text:root.quote,pageNumber:1,messageId:root.messageId,versionId:root.versionId}]};
  const owner:Conversation={id:'owner',title:'Paper',messages:[],createdAt:1,updatedAt:2,annotations:[root],documents:[file]};
  const ws:Workspace={schemaVersion:1,activeConversationId:owner.id,conversations:[owner]};
  const item=(turnId:string)=>exchangeMaterial(root,file,{annotationId:root.id,turnId});
  const a=item('second'), b=item('latest');
  assert.match(a.content,/Unedited turn/);
  assert.doesNotMatch(a.content,/Edited turn|Revised root/);
  const single=relatedWikiMaterials(ws,[a,a]);
  assert(!JSON.stringify(single.groups).includes('Revised root'));
  for(const selected of [[a,b],[b,a]]) {
    const mixed=relatedWikiMaterials(ws,[...selected,...selected]);
    const group=(name:string)=>mixed.groups.find(g=>g.group===name)!.items;
    assert.deepEqual(group('origins'),selected);
    assert.deepEqual(new Set(group('family').map(i=>i.locator?.answerRevisionId)),new Set([original,latest]));
    assert.deepEqual(new Set(group('turns').map(i=>i.id)),new Set(['first','other-old','other-new'].map(id=>item(id).id)));
    assert.doesNotMatch(JSON.stringify(wikiRequestReferences(selected)),/other-old reply|other-new reply|removed reply|Edited turn/);
  }
});

test('a Wiki trash round-trip preserves revision files, link IDs, backup state and unrelated entries', async t => {
  const dir=await fs.mkdtemp(join(tmpdir(),'wiki-bin-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const repo=createWikiStore({directory:join(dir,'one'),now:()=>12});
  const page=await repo.save({expectedRevision:0,draft:draft('Target',document(paragraph('First')))}),id=page.page.id;
  const body=document(paragraph('Second'),{type:'blockMath',attrs:{blockId:'f',latex:'x^2'}});
  await repo.save({id,expectedRevision:1,draft:draft('Target',body)});
  const referring=await repo.save({expectedRevision:0,draft:draft('Referring',document({type:'paragraph',attrs:{blockId:'b'},content:[
    {type:'wikiLink',attrs:{blockId:'link',pageId:id,label:'Target',relation:'related'}}]}))});
  const history=await repo.history(id);
  await assert.rejects(repo.trash({id,expectedRevision:1}));
  await repo.trash({id,expectedRevision:2});
  const [record]=await repo.listTrash();
  assert.equal(record.id,id);assert.deepEqual(await repo.list(),[referring]);
  await assert.rejects(repo.save({id,expectedRevision:2,draft:draft('Stale edit',body)}));
  const archive=await repo.exportHistory();
  assert.equal(archive.filter(r=>r.deletedAt!==undefined).length,1);
  const blank=createWikiStore({directory:join(dir,'blank'),now:()=>12});
  await blank.importHistory(archive);await blank.importHistory(archive);
  assert.deepEqual(await blank.listTrash(),[record]);assert.deepEqual(await blank.list(),[referring]);
  await blank.recoverTrash(record);
  assert.deepEqual(await blank.history(id),history);assert.deepEqual((await blank.list()).find(r=>r.page.id===id)?.page.body,body);
  await blank.trash({id,expectedRevision:2});
  await assert.rejects(blank.purgeTrash([record]));
  const [fresh]=await blank.listTrash();
  await assert.rejects(blank.purgeTrash([fresh,{id:referring.page.id,deletedAt:fresh.deletedAt}]));
  assert.deepEqual(await blank.listTrash(),[fresh]);
  await blank.purgeTrash([fresh]);assert.deepEqual(await blank.listTrash(),[]);
  assert.deepEqual(await blank.list(),[referring]);assert.deepEqual(await blank.history(id),[]);
});

test('Wiki budgets reserve output against a reported window and report local limits without trimming', async()=>{
  const {checkReaderBudget}=await import('../shared/reader-budget.mjs');
  const wire={input:[{role:'user',content:'长文材料'.repeat(1900)}]};
  const guard={purpose:'wiki' as const,inputCap:96000,outputCap:8192};
  const realistic=checkReaderBudget(wire,guard).estimate;
  assert(realistic>12000);
  assert.throws(()=>checkReaderBudget(wire,{...guard,inputCap:12000}),new RegExp(realistic+'.*12000'));
  assert.throws(()=>checkReaderBudget(wire,{...guard,contextWindow:realistic+8191}),/预留输出 8192/);
  assert.throws(()=>checkReaderBudget(wire,{...guard,maxUSD:.01}),/单价/);
  assert.equal(checkReaderBudget(wire,{...guard,contextWindow:realistic+8192}).estimate,realistic);
});

test('Wiki references preserve separate provenance while sharing text from another source or editor target',()=>{
  const item={id:'first',kind:'pdf_excerpt' as const,sourceTitle:'Paper',sourceId:'pdf',content:'same sentence',title:'Q',linkedPageIds:[],createdAt:0};
  const second={...item,id:'second',sourceId:'other',sourceTitle:'Other'};
  const shared=wikiRequestReferences([item,second]);
  assert.equal(shared.length,2);assert.equal(shared[0].text,item.content);
  assert.deepEqual(shared[1].sameAs,{material:1,part:'text'});
  const target={selected:'A same sentence.'};
  const body=wikiRequestReferences([item,second],target);
  for (const source of body) {
    assert.equal(source.text,'');assert.deepEqual(source.sameAs,{body:'selected',from:2,to:15});
  }
});
