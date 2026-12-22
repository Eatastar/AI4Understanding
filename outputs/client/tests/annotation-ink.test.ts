import assert from 'node:assert/strict';
import test from 'node:test';
import type { TextAnnotation } from '@recogito/text-annotator';
import { createNativeAnnotationSurface } from '../src/adapters/annotation-surface';
import { bindPastePage } from '../src/adapters/paste-ranges';

function inkFixture(view: 'text' | 'rendered' | 'source') {
  class Ink extends Set<Range> {
    priority = 0;
    constructor(...ranges: Range[]) { super(ranges); }
  }
  const highlights = new Map<string, Ink>();
  let css = '', writes = 0;
  const style = {
    get textContent() { return css; },
    set textContent(value: string) { writes++; css = value; },
    remove() {},
  };
  const layer = {
    ownerDocument: { createDocumentFragment: () => ({ childElementCount: 0 }) },
    setAttribute() {}, remove() {}, getBoundingClientRect: () => ({ width: 0 }),
  };
  const marks = new Set<string>();
  const paint = (id: string) => ({
    add(name: string) { marks.add(id + ':' + name); },
    remove(name: string) { marks.delete(id + ':' + name); },
  });
  const leaf = {
    dataset: { srcA: '0', srcB: '2' }, hasAttribute: () => true, getAttribute: () => null,
    classList: paint('run'), children: [{classList: paint('token')}], childNodes: [{}],
  };
  const adjacent = { ...leaf, dataset: { srcA: '2', srcB: '4' }, classList: paint('adjacent') };
  const range = { setStart() {}, setEnd() {}, collapsed: false };
  const root = {
    ownerDocument: {
      defaultView: { CSS: { highlights }, Highlight: Ink },
      createElement: (name: string) => name === 'style' ? style : layer,
      createRange: () => range,
      head: { append() {} },
    },
    classList: { contains: (name: string) => view === 'rendered' && name === 'paste-rendered' },
    parentElement: { classList: { contains: (name: string) => view !== 'text' && name === 'paste-page' } },
    querySelectorAll: () => [leaf, adjacent],
    append() {},
  } as unknown as HTMLElement;
  const unbind = bindPastePage(root, '原文邻段');
  const surface = createNativeAnnotationSurface(root, () => 'gold', () => 2, () => ['gold', 'pink'])!;
  surface.setAnnotations([{ id: 'a', target: { selector: [{ start: 0, end: 2, quote: '原文' }] } } as TextAnnotation], true);
  return { surface, highlights, range, unbind, css, marks, writes: () => writes };
}

test('pasted text and raw source scope all ink states without styling the KaTeX glyph tree', () => {
  for (const view of ['rendered', 'source'] as const) {
    const { surface, highlights, unbind, css, marks } = inkFixture(view);
    assert.deepEqual([...marks], view === 'rendered' ? ['run:paste-ink', 'token:paste-ink'] : []);
    const rules = css.split('\n');
    assert.equal(rules.length, 6);
    for (const rule of rules) {
      const target = rule.split('::highlight(')[0];
      assert.equal(target, view === 'rendered' ? '.paste-ink' : '.annotation-plain-text');
    }
    surface.setAnnotations([], true);
    assert.equal(marks.size, 0);
    surface.destroy();
    assert.equal(highlights.size, 0);
    unbind();
  }
});

test('opening and hovering a note keeps its ranges and overlap order without replacing the stylesheet', () => {
  const { surface, highlights, range, unbind, css, writes } = inkFixture('text');
  assert.match(css, /^::highlight\(/);
  const original = [...highlights.keys()];
  assert.equal(original.length, 2);
  const painted = () => [...highlights.values()].filter(ink => ink.has(range as unknown as Range)).map(ink => ink.priority);
  assert.deepEqual(painted(), [0, 0]);
  for (let i = 0; i < 4; i++) {
    surface.setSelected('a');
    assert.deepEqual(painted(), [2, 2]);
    surface.setEmphasized!(true);
    assert.deepEqual(painted(), [2, 2]);
    surface.setEmphasized!(false);
    surface.setSelected(undefined);
    assert.deepEqual(painted(), [0, 0]);
    assert.deepEqual([...highlights.keys()], original);
  }
  assert.equal(writes(), 1);
  surface.setSelected('a');
  surface.destroy();
  assert.equal(highlights.size, 0);
  unbind();
});
