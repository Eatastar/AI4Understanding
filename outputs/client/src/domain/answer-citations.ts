import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
import { normalizeMathDelimiters } from '../adapters/markdown';

const markdown = unified().use(remarkParse).use(remarkMath);
type Node = ReturnType<typeof markdown.parse>['children'][number];
export type CitationRange = readonly [number, number];
export interface AnswerCitation { id: string; quote?: string }
export const citationDestination = '#cite';
export const sourceIdPattern = /^R[1-9]\d*\.[1-9]\d*$/u;
const word = /[\p{L}\p{N}]/u;
const maxQuote = 240;

/** Citation link titles are source data, including any literal TeX delimiters. */
export function normalizeCitedAnswerMath(answer: string): string {
  if (!answer.includes(citationDestination) || (!answer.includes('\\(') && !answer.includes('\\['))) return normalizeMathDelimiters(answer);
  const parts: string[] = [];
  let offset = 0;
  function visit(node: Node) {
    if (node.type === 'link' && node.url === citationDestination) {
      const start = node.position?.start.offset, end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      parts.push(normalizeMathDelimiters(answer.slice(offset, start)), answer.slice(start, end));
      offset = end;
    } else if ('children' in node) node.children.forEach(visit);
  }
  markdown.parse(answer).children.forEach(visit);
  parts.push(normalizeMathDelimiters(answer.slice(offset)));
  return parts.join('');
}

// Older answers can contain a literal quotation immediately before the ID.
export function precedingCitationQuote(before: string): string | undefined {
  const match = /(?:“([^“”\n]+)”|「([^「」\n]+)」|"([^"\n]+)")\s*$/u.exec(before.slice(-maxQuote - 12));
  return match?.slice(1).find(Boolean);
}

export function answerCitations(answer: string): AnswerCitation[] {
  if (!answer.includes('[R')) return [];
  const citations: AnswerCitation[] = [];
  function visit(node: Node) {
    if (node.type === 'link') {
      const label = node.children[0];
      if (node.url === citationDestination && node.children.length === 1 && label?.type === 'text' && sourceIdPattern.test(label.value)) {
        citations.push({ id: label.value, quote: node.title ?? undefined });
      }
    } else if (node.type === 'text') {
      for (const match of node.value.matchAll(/\[(R[1-9]\d*\.[1-9]\d*)\]/gu)) {
        citations.push({ id: match[1], quote: precedingCitationQuote(node.value.slice(0, match.index)) });
      }
    } else if ('children' in node && node.type !== 'linkReference') {
      node.children.forEach(visit);
    }
  }
  markdown.parse(answer).children.forEach(visit);
  return citations;
}

// Keep letters, case, mathematical signs and word boundaries. Only layout
// whitespace may differ. Offsets refer to the original UTF-16 source string.
function literalText(text: string) {
  let value = '';
  const offsets: number[] = [];
  for (const match of text.matchAll(/\s+|\S/gu)) {
    const part = match[0], at = match.index;
    if (/\s/u.test(part)) {
      if (!word.test(text[at - 1] ?? '') || !word.test(text[at + part.length] ?? '')) continue;
      value += ' ';
      offsets.push(at);
    } else {
      value += part;
      for (let i = 0; i < part.length; i++) offsets.push(at + i);
    }
  }
  return { value, offsets };
}

export function citationRanges(text: string, quotes: readonly string[]): CitationRange[] {
  if (!quotes.length) return [];
  const source = literalText(text);
  const found: CitationRange[] = [];
  for (const raw of new Set(quotes)) {
    const quote = raw.trim();
    if (!quote || quote.length > maxQuote || /[\uFFFD\p{Co}]/u.test(quote)) continue;
    const term = literalText(quote).value;
    const at = source.value.indexOf(term);
    if (!term || at < 0 || source.value.indexOf(term, at + 1) !== -1) continue;
    const start = source.offsets[at], end = source.offsets[at + term.length - 1] + 1;
    // A partial Latin word or identifier is not a quotation of that word.
    const identifier = /[\p{Script=Latin}\p{Script=Greek}\p{N}_]/u;
    if ((identifier.test(text[start - 1] ?? '') && identifier.test(text[start])) ||
        (identifier.test(text[end] ?? '') && identifier.test(text[end - 1]))) continue;
    found.push([start, end]);
  }
  const ranges: [number, number][] = [];
  for (const [start, end] of found.sort((a,b) => a[0] - b[0] || a[1] - b[1])) {
    const last = ranges.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }
  return ranges;
}

/** Distinct quotations in the same paragraph are separate destinations. */
export function citedPassages(answer: string, allowed: readonly string[]): AnswerCitation[] {
  const byId = new Map(allowed.map(id => [id, new Set<string | undefined>()]));
  const entries: AnswerCitation[] = [];
  for (const ref of answerCitations(answer)) {
    const seen = byId.get(ref.id);
    if (!seen || seen.has(ref.quote)) continue;
    seen.add(ref.quote);
    entries.push(ref);
  }
  for (const [id, seen] of byId) if (!seen.size) entries.push({ id });
  return entries;
}

export function citationExcerpt(text: string, quote: string | undefined) {
  const [match] = quote ? citationRanges(text, [quote]) : [];
  if (!match) return;
  const [from, to] = match;
  // Display only the cited lines, bounding context on an unwrapped prose line.
  // These are text offsets; only the original reader selection measures glyphs.
  const before = text.slice(0, from).match(/[^\r\n]{0,64}$/u)![0];
  const after = text.slice(to).match(/^[^\r\n]{0,64}/u)![0];
  const start = from - before.length;
  return { start, text: text.slice(start, to + after.length), marks: [[from - start, to - start]] as CitationRange[], fullMarks: [match] };
}
