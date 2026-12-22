import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { OutlineEntry } from './reader-navigation';

const markdown = unified().use(remarkParse).use(remarkGfm);
type Point = {offset: number};
export type ReadingNode = {
  type: string; value?: string; children?: ReadingNode[]; depth?: number; url?: string; identifier?:string; start?: number;
  align?: ('left'|'right'|'center'|null)[]; lang?: string; position: {start: Point; end: Point};
};
export interface ReadingRun { start: number; end: number; value: string; display?: boolean }
function visit(node: ReadingNode, fn: (node: ReadingNode) => void) {
  fn(node);
  node.children?.forEach(child => visit(child, fn));
}

// Reserve TeX before GFM handles table pipes, underscores and backslashes.
// Equal UTF-16 lengths keep every mdast offset in the original coordinate space.
function protectMath(raw: string, root: ReadingNode) {
  const skip: [number, number][] = [];
  visit(root, node => {
    if (['code','inlineCode','html','definition'].includes(node.type)) skip.push([node.position.start.offset, node.position.end.offset]);
  });
  const formulas = new Map<number, ReadingRun>(), parts: string[] = [];
  const open = /\$\$?|\\[([]|\\begin\{(aligned\*?|cases|[bpvVB]?matrix|gathered|split|align\*?|equation\*?)\}/g;
  let cursor = 0, blocked = 0;
  const closing = new Map<string,number>();
  const escaped = (at: number) => {
    let count = 0;
    while (at && raw[--at] === '\\') count++;
    return count % 2 === 1;
  };
  for (let m; (m = open.exec(raw));) {
    const start = m.index, left = m[0], body = open.lastIndex;
    while (skip[blocked]?.[1] <= start) blocked++;
    if (skip[blocked]?.[0] <= start) { open.lastIndex = skip[blocked][1]; continue; }
    if (escaped(start) || left === '$' && /\s/.test(raw[body])) continue;
    const right = m[1] ? '\\end{' + m[1] + '}' : left === '\\(' ? '\\)' : left === '\\[' ? '\\]' : left;
    const limit = Math.min(skip[blocked]?.[0] ?? raw.length, body + 32768);
    // Cache failed/far-away closing searches as well. Repeated broken
    // openers in copied text must not rescan the entire rest of the input.
    let close = closing.get(right) ?? 0;
    if (close !== -1 && close < body) {
      close = raw.indexOf(right, body);
      while (close >= 0 && escaped(close)) close = raw.indexOf(right, close + right.length);
      closing.set(right,close);
    }
    if (close <= body || close >= limit) continue;
    if (left === '$' && (/\s/.test(raw[close - 1]) || /[\d$]/.test(raw[close + 1]) || /[\r\n]/.test(raw.slice(body,close)))) continue;
    const end = close + right.length;
    const value = m[1] ? raw.slice(start,end) : raw.slice(body,close);
    if (!value.trim()) continue;
    formulas.set(start, { start, end, value, display: left !== '$' && left !== '\\(' });
    parts.push(raw.slice(cursor,start), '\uE001'.repeat(end-start));
    open.lastIndex = cursor = end;
  }
  return { masked: cursor ? parts.join('') + raw.slice(cursor) : raw, formulas };
}

// Pair plain runs with their exact source spans, including escaped punctuation,
// entities and line prefixes stripped by nested quotes/lists.
export function readingRuns(node: ReadingNode, doc: Pick<ReadingDocument,'masked'|'formulas'|'raw'>) {
  const { masked, formulas, raw } = doc;
  let start = node.position.start.offset;
  const end = node.position.end.offset;
  if (node.type === 'html' || node.type === 'image' || node.type === 'imageReference')
    return [{start,end,value:raw.slice(start,end)}] as ReadingRun[];
  const value = node.value ?? '', runs: ReadingRun[] = [];
  if (node.type === 'code') {
    const fence = /^ {0,3}(?:\x60{3,}|~{3,})[^\r\n]*(?:\r\n?|\n)/.exec(raw.slice(start,end));
    if (fence) start += fence[0].length;
  } else if (node.type === 'inlineCode') start += /^\x60+/.exec(raw.slice(start,end))?.[0].length ?? 0;
  let i = 0;
  while (i < value.length && start < end) {
    const formula = formulas.get(start);
    if (formula && value[i] === '\uE001') {
      runs.push(formula); i += formula.end - start; start = formula.end; continue;
    }
    if (value[i] === masked[start]) {
      const a = start, b = i;
      do { start++; i++; } while (i < value.length && start < end && value[i] === masked[start] && !formulas.has(start));
      runs.push({ start:a, end:start, value:value.slice(b,i) }); continue;
    }
    const entity = masked[start] === '&' ? /^&(?:#\d+|#x[\da-f]+|[a-z]\w*);/i.exec(masked.slice(start, Math.min(start+40,end))) : null;
    if (entity) {
      const char = String.fromCodePoint(value.codePointAt(i)!);
      runs.push({start,end:start+entity[0].length,value:char}); i+=char.length; start+=entity[0].length;
    } else if (masked[start] === '\\' && masked[start+1] === value[i]) {
      // Markdown would consume the slash on an unclosed TeX delimiter.
      // Preserve it verbatim, and only decode actual Markdown escapes.
      const unclosed = value[i] === '(' || value[i] === '[';
      runs.push({start,end:start+2,value:unclosed ? raw.slice(start,start+2) : value[i]});
      i++; start+=2;
    } else if (value[i] === ' ' && /[\r\n]/.test(masked[start])) {
      runs.push({start,end:start+1,value:value[i++]});start++;
    } else start++;
  }
  // An unfamiliar normalization must never silently drop the user's text.
  return i === value.length ? runs : [{start:node.position.start.offset,end,value:raw.slice(node.position.start.offset,end)}];
}

export type ReadingDocument = {raw:string; masked:string; formulas:Map<number, ReadingRun>; root:ReadingNode; outline:OutlineEntry[]; title:string};
const compact = (s:string) => s.replace(/\s+/g,' ').trim();
export function parseReading(raw: string): ReadingDocument {
  const parse = (source:string) => markdown.parse(source) as unknown as ReadingNode;
  try {
    const original = parse(raw);
    const { masked, formulas } = protectMath(raw, original);
    const root = masked === raw ? original : parse(masked);
    const outline: OutlineEntry[] = [];
    let first = '';
    visit(root, node => {
      if (node.type !== 'heading' && (node.type !== 'paragraph' || first)) return;
      const words: string[] = [];
      visit(node, leaf => {
        if (leaf.type === 'text' || leaf.type === 'inlineCode') {
          for (const run of readingRuns(leaf,{raw,masked,formulas})) words.push(run.value);
        }
      });
      const title = compact(words.join(''));
      if (!title || !/[\p{L}\p{N}]/u.test(title)) return;
      if (node.type === 'heading') outline.push({key:String(node.position.start.offset),title,depth:(node.depth || 1)-1,pageIndex:0});
      else first = title;
    });
    const title = Array.from((outline[0]?.title || first).slice(0,120)).slice(0,60).join('');
    return {raw,masked,formulas,root,outline,title};
  } catch {
    const position = {start:{offset:0},end:{offset:raw.length}};
    return { raw, masked:raw, formulas:new Map(), outline:[], title:compact(raw.slice(0,60)),
      root:{type:'root', position, children:[{type:'paragraph',position,children:[{type:'text',position,value:raw}]}]} };
  }
}
// Hand the parsed tree directly to the first reader, without retaining old
// documents when readers close. A re-open parses only if the page changed.
const prepared = new WeakMap<{text:string},ReadingDocument>();
export function prepareReading(page:{text:string},parsed:ReadingDocument) {
  if(page.text === parsed.raw) prepared.set(page,parsed);
}
export function openReading(page:{text:string}) {
  const doc = prepared.get(page);
  prepared.delete(page);
  return doc?.raw === page.text ? doc : parseReading(page.text);
}
