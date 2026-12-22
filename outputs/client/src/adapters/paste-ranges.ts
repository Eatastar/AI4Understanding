// One immutable index per mounted, rendered page. A mathematical expression
// is a single source token, even if KaTeX draws many independent glyphs.
type Leaf = {el:HTMLElement; a:number; b:number; atom:boolean};
const pages = new WeakMap<HTMLElement,{source:string; leaves:Leaf[]}>();
export function bindPastePage(root:HTMLElement, source:string) {
  const leaves = Array.from(root.querySelectorAll<HTMLElement>('[data-src-a]'), el => ({
    el, a:Number(el.dataset.srcA), b:Number(el.dataset.srcB), atom:el.hasAttribute('data-src-atom')
  }));
  pages.set(root,{source,leaves});
  return () => { pages.delete(root); };
}
export const pasteSource = (root:HTMLElement) => pages.get(root)?.source;

// Reuse the source index to visit just the runs intersecting this anchor.
// Range endpoints are half-open, so adjacent runs remain unmarked.
export function pasteLeafElements(root: HTMLElement, {start,end}: {start:number; end:number}) {
  const page = pages.get(root);
  if (!page) return [];
  const {leaves} = page;
  const nodes: HTMLElement[] = [];
  for (let i = lowerBound(leaves, l=>l.b>start); i < leaves.length && leaves[i].a < end; i++) {
    nodes.push(leaves[i].el);
  }
  return nodes;
}

function lowerBound(leaves:Leaf[], test:(leaf:Leaf)=>boolean) {
  let lo = 0, hi = leaves.length;
  while(lo < hi) {
    const mid = (lo+hi) >>> 1;
    if (test(leaves[mid])) hi = mid; else lo = mid+1;
  }
  return lo;
}
function point(leaf:Leaf, offset:number, last:boolean):[Node,number] {
  const el = leaf.el;
  if (leaf.atom) return [el,last ? el.childNodes.length : 0];
  const walker = el.ownerDocument.createTreeWalker(el,NodeFilter.SHOW_TEXT);
  let left = Math.max(0,offset-leaf.a), node:Node|null;
  while ((node=walker.nextNode())) {
    const length = (node as Text).length;
    if (left<=length) return [node,left];
    left-=length;
  }
  return [el,el.childNodes.length];
}
export function pasteRange(root:HTMLElement, start:number, end:number) {
  const page = pages.get(root);
  const range = root.ownerDocument.createRange();
  if (!page) {
    const text = root.querySelector('.annotation-plain-text')?.firstChild;
    if (!text || text.nodeType!==3 || end>(text as Text).length) return null;
    range.setStart(text,start); range.setEnd(text,end); return range;
  }
  const {leaves} = page;
  const first = leaves[lowerBound(leaves,l=>l.b>start)];
  const last = leaves[lowerBound(leaves,l=>l.a>=end)-1];
  if (!first || !last || first.a>=end || last.b<=start) return null;
  range.setStart(...point(first,start,false)); range.setEnd(...point(last,end,true));
  return range.collapsed ? null : range;
}
function localOffset(leaf:Leaf, range:Range, last:boolean) {
  const {el,a,b,atom} = leaf;
  const node = last ? range.endContainer : range.startContainer;
  if (atom || !el.contains(node)) return last ? b : a;
  const prefix = el.ownerDocument.createRange();
  prefix.selectNodeContents(el);
  prefix.setEnd(node,last ? range.endOffset : range.startOffset);
  return Math.min(b,a+prefix.toString().length);
}
export function pasteSelector(root:HTMLElement, range:Range) {
  const page = pages.get(root);
  if (!page || range.collapsed) return null;
  const {leaves,source} = page;
  // Boundaries may be text offsets, descendants inside a formula, or parent
  // element offsets (selectNode/selectAll). Skip empty edge intersections.
  const first = leaves[lowerBound(leaves,l=>range.comparePoint(l.el,l.el.childNodes.length)>=0)];
  const last = leaves[lowerBound(leaves,l=>range.comparePoint(l.el,0)>0)-1];
  if (!first || !last) return null;
  const start = localOffset(first,range,false), end = localOffset(last,range,true);
  return start<end ? {start,end,quote:source.slice(start,end)} : null;
}

// WebView2 dispatches pointerup to the margin when a drag leaves the column.
// The final selectionchange can also arrive after the release. Only follow a
// gesture started in this page, never a gamepad preview or a selection in a card.
export function watchPasteSelection(root: HTMLElement, accept: (range: Range) => void) {
  const doc = root.ownerDocument, view = doc.defaultView;
  if (!view) return;
  let pointer: number | undefined, released = false, frame = 0;
  const reset = () => {
    pointer = undefined;
    released = false;
    view.cancelAnimationFrame(frame);
    frame = 0;
  };
  const down = (event: PointerEvent) => {
    reset();
    if (event.button === 0 && root.contains(event.target as Node)) pointer = event.pointerId;
  };
  const schedule = () => {
    if (!released || frame) return;
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      const selection = doc.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed || doc.documentElement.hasAttribute('data-gamepad-reading')) return;
      const range = selection.getRangeAt(0);
      if (root.contains(range.startContainer) && root.contains(range.endContainer)) accept(range);
    });
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId !== pointer || event.button !== 0) return;
    pointer = undefined;
    released = true;
    schedule();
  };
  doc.addEventListener('pointerdown', down, true);
  doc.addEventListener('pointerup', up, true);
  doc.addEventListener('pointercancel', reset, true);
  doc.addEventListener('selectionchange', schedule);
  view.addEventListener('blur', reset);
  return () => {
    reset();
    doc.removeEventListener('pointerdown', down, true);
    doc.removeEventListener('pointerup', up, true);
    doc.removeEventListener('pointercancel', reset, true);
    doc.removeEventListener('selectionchange', schedule);
    view.removeEventListener('blur', reset);
  };
}

// Save an actual text position rather than a pixel height during reflow.
export function pasteAnchor(root:HTMLElement, viewport:HTMLElement) {
  if (viewport.scrollTop < 2) return {sourceOffset:0,sourceY:0};
  const vr = viewport.getBoundingClientRect(), box = root.getBoundingClientRect();
  const x = Math.max(vr.left,box.left)+8, y = vr.top+Math.min(80,vr.height*.2);
  const doc = root.ownerDocument;
  const caret = doc.caretRangeFromPoint?.(x,y);
  const page = pages.get(root);
  if (caret && root.contains(caret.startContainer)) {
    const el = caret.startContainer.parentElement?.closest<HTMLElement>('[data-src-a]');
    let offset:number|undefined;
    if (el && page) {
      const leaf = page.leaves[lowerBound(page.leaves,l=>l.a>=Number(el.dataset.srcA))];
      if (leaf) offset = localOffset(leaf,caret,false);
    } else if (!page && caret.startContainer.nodeType===3) offset=caret.startOffset;
    if (offset!==undefined) {
      const rect = pasteRange(root,offset,offset+1)?.getBoundingClientRect();
      if (rect?.height) return {sourceOffset:offset,sourceY:rect.top-vr.top};
    }
  }
  if (page) {
    const leaf=page.leaves[lowerBound(page.leaves,l=>l.el.getBoundingClientRect().bottom>=y)];
    if (leaf) return {sourceOffset:leaf.a,sourceY:leaf.el.getBoundingClientRect().top-vr.top};
  }
  return {sourceOffset:undefined,sourceY:undefined};
}
