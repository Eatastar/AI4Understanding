import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { SourceCitation } from './wiki-types';

type CitationFooter = { citations: SourceCitation[]; decorations: DecorationSet };
const footers = new WeakMap<ProseMirrorNode, CitationFooter>();
const hiddenInBody = { class: 'wiki-reading-citation-tail' };

// Older entries store a draft's sources in the last paragraph, or in paragraphs of their own.
export function wikiCitationFooter(doc: ProseMirrorNode): CitationFooter {
  const cached = footers.get(doc);
  if (cached) return cached;
  const citations: SourceCitation[] = [], hidden: Decoration[] = [];
  let end = doc.content.size;
  for (let i = doc.childCount - 1; i >= 0; i--) {
    const block = doc.child(i);
    if (block.type.name !== 'paragraph') break;
    const start = end - block.nodeSize;
    const previousCount = citations.length;
    let offset = block.content.size;
    for (let j = block.childCount - 1; j >= 0; j--) {
      const child = block.child(j);
      if (child.type.name === 'sourceCite') citations.push(child.attrs as SourceCitation);
      else if (child.type.name !== 'hardBreak' && !(child.isText && !child.text!.trim())) break;
      offset -= child.nodeSize;
    }
    if (offset > 0) {
      if (citations.length > previousCount) hidden.push(Decoration.inline(start + 1 + offset, end - 1, hiddenInBody));
      break;
    }
    hidden.push(Decoration.node(start, end, hiddenInBody));
    end = start;
  }
  const footer = { citations: citations.reverse(), decorations: citations.length ? DecorationSet.create(doc, hidden) : DecorationSet.empty };
  footers.set(doc, footer);
  return footer;
}

