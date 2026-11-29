import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFormulas } from '../src/adapters/source-math';
import { pdfExcerptGeometry, projectPdfSelection } from '../src/adapters/pdf-excerpt';
import { answerCitations, citationExcerpt, citationRanges, citedPassages, normalizeCitedAnswerMath } from '../src/domain/answer-citations';
import { hasSelectionBar, selectionLayout } from '../src/adapters/pdf-selection-layout';

test('rendering answer math preserves both model quotations of one paragraph', () => {
  const links = String.raw`[R2.1](#cite "use \(z\) here") and [R2.1](#cite "see \[w\]")`;
  const answer = String.raw`For \(z\), ${links}.`;
  const rendered = normalizeCitedAnswerMath(answer);
  assert.equal(rendered, `For $z$, ${links}.`);
  assert.deepEqual(answerCitations(rendered), answerCitations(answer));
});

test('source math retains literal offsets for prose, inline math, display matrices, superscripts and conjugates', () => {
  const text = '原文  $a_i$ and \\(\\bar z\\).\n\\[M=\\begin{pmatrix}1&1+\\lambda^{-1}\\\\1&1+\\lambda\\end{pmatrix}\\]\n$$x^2$$';
  const formulas = sourceFormulas(text);
  assert.deepEqual(formulas.map(f => text.slice(f.start, f.end)), ['$a_i$', '\\(\\bar z\\)', text.split('\n')[1], '$$x^2$$']);
  assert.match(formulas[2].html, /<mtable\b/);
  assert.match(formulas[2].html, /<msup>/);
  assert.match(formulas[1].html, /<mover/);
  assert.match(formulas[3].html, /katex-display/);
  const environment = '\\begin{aligned}u &= \\begin{pmatrix}x\\\\y\\end{pmatrix}\\end{aligned}';
  const bare = sourceFormulas(environment);
  assert.equal(bare.length, 1);
  assert.equal(bare[0].end, environment.length);
  assert.match(bare[0].html, /<mtable\b/);
});

test('literal source text survives currency, code, escaped, invalid and unterminated math', () => {
  const tick = String.fromCharCode(96);
  for (const text of ['$5 and $10', '\\$5', tick + '$x$ \\(y\\)' + tick, '~~~\n\\[x\\]\n~~~',
    '\\\\(not math\\\\)', '$\\unknownSourceCommand{x}$', '$$\nunclosed', 'PDF: ( 1 1 + λ−1 )']) assert.deepEqual(sourceFormulas(text), [], text);
  const text = '<img src="x" onerror="alert(1)"> $x$';
  assert.deepEqual(sourceFormulas(text).map(f => text.slice(f.start, f.end)), ['$x$']);
});

const run = (str: string, x: number, y: number) => ({ str, dir: 'ltr', transform: [10, 0, 0, 10, x, y], width: str.length * 5, height: 10, fontName: 'text', hasEOL: true });
const viewport = { width: 240, height: 300, transform: [1, 0, 0, -1, 0, 300] } as Parameters<typeof pdfExcerptGeometry>[1];
const items = [run('First z', 20, 260), run('1 + x', 55, 230), run('First z', 20, 160), run('1 + x', 55, 130)];
const content: Parameters<typeof pdfExcerptGeometry>[0] = { items, styles: { text: { ascent: .8, descent: -.2, vertical: false, fontFamily: 'serif' } }, lang: null };
const page = 'First z\n1 + x\nFirst z\n1 + x';
const measure = (s: string) => s.length * 5;

test('native PDF crops keep the anchored occurrence when selection loses line breaks', () => {
  const start = page.lastIndexOf('First');
  const found = pdfExcerptGeometry(content, viewport, page, 'First z1 + x', start, measure);
  assert.ok(found);
  assert.ok(found.rect.y > .4 && found.rect.y < .5);
  assert.equal(found.offset, 'Firstz1+x'.length);
  assert.equal(pdfExcerptGeometry(content, viewport, page, 'First z1 + x', undefined, measure), undefined);
  assert.equal(pdfExcerptGeometry(content, viewport, page.replace('First', 'Other'), 'First z', start, measure), undefined);
});

test('a selection inside one text run crops only the chosen characters', () => {
  const row = { ...content, items: [run('prefix alpha suffix', 10, 150)] };
  const found = pdfExcerptGeometry(row, viewport, 'prefix alpha suffix', 'alpha', undefined, measure);
  assert.ok(found);
  assert.ok(found.rect.x * 240 > 35 && found.rect.x * 240 < 45);
  assert.ok(found.width < 45);
});

test('a block ID, the user selection and a proposed proof step are insufficient to identify cited words', () => {
  const source = 'Definition 1. The initial state is fixed. Only the second identity bounds the age.';
  const bare = answerCitations('结论在这里 [R1.1]。');
  assert.deepEqual(citationRanges(source, bare.flatMap(c => c.quote ?? [])), []);
  const selected = 'Only the second identity bounds the age.';
  const links = answerCitations('真正所用的条件 [R1.1](#cite "' + selected + '")。');
  assert.deepEqual(links, [{id:'R1.1', quote:selected}]);
  assert.deepEqual(citationRanges(source, [selected]), [[source.indexOf(selected), source.length]]);
  assert.deepEqual(answerCitations('原文“' + selected + '” [R1.1]。'), links);
  assert.deepEqual(answerCitations('~ignored~ ' + String.fromCharCode(96) + '[R2.2]' + String.fromCharCode(96) + ' [R2.3](https://example.org) '), []);
});

test('two similar formulas and two claims in one paragraph retain their own exact spans', () => {
  const source = 'Header. a = max(0, −val h),   e = max(0, deg h). Footer.';
  const a = 'a=max(0,−val h)', e = 'e=max(0,deg h)';
  const refs = answerCitations('先看 [R2.1](#cite "'+e+'")。另一步 [R2.1](#cite "'+a+'")。再次 [R2.1](#cite "'+e+'")。');
  const ranges = citationRanges(source,refs.map(r => r.quote!));
  assert.deepEqual(ranges.map(([start,end])=>source.slice(start,end)),['a = max(0, −val h)','e = max(0, deg h)']);
  assert.deepEqual(citationRanges(source,[e]).map(([start,end])=>source.slice(start,end)),['e = max(0, deg h)']);
  for (const wrong of ['max(0,','e=max(0,−val h)','a=max(0,-val h)','footer.','ead','v al h']) assert.deepEqual(citationRanges(source,[wrong]),[]);
  assert.deepEqual(citationRanges('The event\nage is bounded.', ['event age']), [[4,13]]);
  assert.deepEqual(citationRanges('The rapist', ['therapist']), []);
});

test('the two citations of one block have independent previews, preserving line context and original offsets', () => {
  const text = 'Introduction.\r\nleft = 1, right = 2. (5)\r\nA separate calculation follows.\r\nend = 4. (6)';
  const answer = 'One [R4.2](#cite "right = 2"). Two [R4.2](#cite "end = 4"). Again [R4.2](#cite "right = 2"). [R5.1] [R9.9]';
  assert.deepEqual(citedPassages(answer, ['R4.2','R5.1','R7.1']), [
    {id:'R4.2',quote:'right = 2'}, {id:'R4.2',quote:'end = 4'}, {id:'R5.1',quote:undefined}, {id:'R7.1'},
  ]);
  const first = citationExcerpt(text, 'right = 2')!;
  assert.equal(first.text,'left = 1, right = 2. (5)');
  assert.equal(first.start, text.indexOf('left'));
  assert.deepEqual(first.marks.map(([lo,hi])=>first.text.slice(lo,hi)), ['right = 2']);
  assert.deepEqual(first.fullMarks, [[text.indexOf('right'),text.indexOf('right')+'right = 2'.length]]);
  assert.equal(citationExcerpt(text,'end = 4')?.text,'end = 4. (6)');
  assert.equal(citationExcerpt(text,undefined),undefined);
  assert.equal(citationExcerpt(text,'not in the source'),undefined);
  assert.equal(citationExcerpt('same here, same here','same here'),undefined);
  const long = '𝑥'.repeat(200)+' this sentence spans\ntwo lines '+'𝑦'.repeat(200);
  const multi = citationExcerpt(long,'this sentence spans two lines')!;
  assert.equal(multi.text.slice(...multi.marks[0]), 'this sentence spans\ntwo lines');
  assert.equal(multi.text, '𝑥'.repeat(63)+' this sentence spans\ntwo lines '+'𝑦'.repeat(63));
});

test('original page selection rectangles project separately onto the rounded crop bitmap and clip at its edges', () => {
  const crop = { x: .125, y: .25, width: .251, height: .201 };
  const image = { width: 181, height: 181, pdfScale: 3 };
  const boxes = [
    { left: .1, top: .26, right: .2, bottom: .28 },
    { left: .3, top: .34, right: .5, bottom: .36 },
    { left: 0, top: .25, right: .1, bottom: .26 },
  ];
  const projected = projectPdfSelection(boxes, crop, viewport, image);
  assert.deepEqual(projected.map(b => [b.x, b.y, b.width, b.height].map(n => Math.round(n * 181))), [[0,9,54,18],[126,81,55,18]]);
  assert.deepEqual(projectPdfSelection([], crop, viewport, image), []);
});

test('partial right-to-left and vertical text runs crop in their direction of advance', () => {
  const r = {...run('ABCD', 20, 200), dir: 'rtl'};
  const rtl = pdfExcerptGeometry({...content, items:[r]}, viewport, 'ABCD', 'B', 1, measure)!;
  assert.equal(rtl.runs[0].transform[4], 30);
  const v = {...r, dir:'ttb', height: 40};
  const vertical = pdfExcerptGeometry({...content, items:[v], styles:{text:{...content.styles.text, vertical:true}}}, viewport, 'ABCD', 'B', 1, measure)!;
  assert.equal(vertical.runs[0].height, 10);
  assert.equal(vertical.runs[0].transform[5], 190);
});

test('only the selected geometry distinguishes scripts and aligned columns from ordinary wrapped text', () => {
  const plain = [run('This paragraph mentions a matrix and a fraction.',10,100),run('Its next line contains ordinary prose.',10,87)];
  assert.equal(selectionLayout(plain).stacked,false);
  assert.equal(selectionLayout([run('x',10,100),{...run('2',15,105),height:7,transform:[7,0,0,7,15,105]}]).stacked,true);
  assert.equal(selectionLayout([run('a',10,100),run('b',35,100),run('c',10,86),run('d',35,86)]).stacked,true);
  assert.equal(selectionLayout([run('a',10,100),run('b',10,86)]).stacked,false);
});

test('a separate overbar is evidence only when it overlaps a selected glyph in transformed PDF coordinates', () => {
  const names={save:1,restore:2,transform:3,constructPath:4,paintFormXObjectBegin:5,paintFormXObjectEnd:6,endPath:7};
  const ops={fnArray:[1,3,4,2],argsArray:[[],[1,0,0,1,50,100],[10,[],[0,7,6,7]],[]]} as Parameters<typeof hasSelectionBar>[1];
  assert.equal(hasSelectionBar(selectionLayout([run('z',50,100)]),ops,names),true);
  assert.equal(hasSelectionBar(selectionLayout([run('z',70,100)]),ops,names),false);
});

test('automatic capture declines a rectangle containing text outside the selected reading sequence', () => {
  const cols = {...content,items:[run('a',10,150),run('b',100,100),run('other column',30,125)]};
  assert.ok(pdfExcerptGeometry(cols,viewport,'a b other column','a b',0,measure));
  assert.equal(pdfExcerptGeometry(cols,viewport,'a b other column','a b',0,measure,true),undefined);
});
