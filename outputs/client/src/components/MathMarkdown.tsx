import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { defaultRehypePlugins, Streamdown, type Components } from 'streamdown';
import { createMathPlugin } from '@streamdown/math';
import { ReaderCitations } from './reader-citations';
import { t } from '../i18n/locale';
import { normalizeMathDelimiters } from '../adapters/markdown';
import { citationDestination, normalizeCitedAnswerMath, precedingCitationQuote, sourceIdPattern } from '../domain/answer-citations';

const plugins = { math: createMathPlugin({ singleDollarTextMath: true }) };

interface MarkdownElement {
  type: string;
  value?:string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownElement[];
}

interface MarkdownSlots {
  afterBlock(index: number, count: number): ReactNode;
  afterAnswer(count: number): ReactNode;
}

const slotsContext = createContext<MarkdownSlots | undefined>(undefined);
const blockTag = 'annotation-answer-block';
const endTag = 'annotation-answer-end';

/** Keep stable top-level block boundaries for locating selectable passages and
 * placing the controls for saved sub-annotations. */
function wrapAnnotationBlocks() {
  return (tree: { children: MarkdownElement[] }) => {
    const count = tree.children.filter(node => node.type === 'element').length;
    let index = 0;
    tree.children = tree.children.map(node => node.type === 'element'
      ? { type: 'element', tagName: blockTag, properties: { index: index++, count }, children: [node] }
      : node);
    tree.children.push({ type: 'element', tagName: endTag, properties: { count }, children: [] });
  };
}

const annotationRehypePlugins = [...Object.values(defaultRehypePlugins), wrapAnnotationBlocks];
const citationTag='reader-source-ref';
function markCitations() {
  const process=(node:MarkdownElement)=>{
    if (!node.children || ['pre','a','button','code','math','svg'].includes(node.tagName??'') || (node.properties && 'className' in node.properties && String(node.properties.className).includes('katex'))) return;
    node.children=node.children.flatMap(child=>{
      if (child.tagName==='a' && child.properties?.href===citationDestination && child.children?.length===1) {
        const id=child.children[0].value;
        if (id && sourceIdPattern.test(id)) return [{type:'element',tagName:citationTag,properties:{title:child.properties.title},children:[{type:'text',value:'['+id+']'}]}];
      }
      if (child.type!=='text' || !child.value) {process(child);return [child];}
      const parts=child.value.split(/(\[R[1-9]\d*\.[1-9]\d*\])/gu);
      return parts.map((value,i)=> i%2
        ? {type:'element',tagName:citationTag,properties:{title:precedingCitationQuote(parts[i-1])},children:[{type:'text',value}]} : {type:'text',value}).filter(part=>part.type!=='text'||part.value);
    });
  };
  return process;
}
const citationPlugins=[...Object.values(defaultRehypePlugins),markCitations];
const annotatedCitationPlugins=[...citationPlugins,wrapAnnotationBlocks];
const citationComponents:Components={
  [citationTag]:function SourceLink({children,node}) {
    const context=useContext(ReaderCitations), label=String(children), id=label.slice(1,-1);
    const title = node?.properties.title;
    const quote = typeof title === 'string' ? title : undefined;
    if (context?.ids.includes(id)) return <button type="button" className="reader-inline-source" data-reader-inline={id} onClick={()=>context.open(id)}>{label}</button>;
    return <>{label}{quote?.trim() && <> {t('模型给出的引文（未在原文核实）')} <q dir="auto">{quote}</q></>}</>;
  }
};
const annotationComponents: Components = {
  [blockTag]: function AnnotationAnswerBlock({ node, children }) {
    const slots = useContext(slotsContext);
    const index = Number(node?.properties.index), count = Number(node?.properties.count);
    return <><div className="parent-answer-block" data-parent-answer-block={index}>{children as ReactNode}</div>{slots?.afterBlock(index, count)}</>;
  },
  [endTag]: function AnnotationAnswerEnd({ node }) {
    return useContext(slotsContext)?.afterAnswer(Number(node?.properties.count)) ?? null;
  },
};

/** Shared presentation for replies, with optional block slots for a parent annotation. */
const referenceHiddenElements = ['img', 'picture', 'iframe', 'video', 'audio', 'source'] as const;

export function MathMarkdown({ children, streaming = false, slots, referencePreview = false }: {
  children: string; streaming?: boolean; slots?: MarkdownSlots; referencePreview?: boolean;
}) {
  const citations=useContext(ReaderCitations);
  const hasSavedCitations = citations !== null;
  const markdown = useMemo(() => hasSavedCitations ? normalizeCitedAnswerMath(children) : normalizeMathDelimiters(children), [children, hasSavedCitations]);
  const content = <Streamdown className="annotation-markdown" plugins={plugins} mode={streaming ? 'streaming' : 'static'} isAnimating={streaming} tableMaxHeight="none" controls={false}
    components={citations ? (slots ? {...annotationComponents,...citationComponents} : citationComponents) : slots ? annotationComponents : undefined}
    rehypePlugins={citations ? (slots ? annotatedCitationPlugins : citationPlugins) : slots ? annotationRehypePlugins : undefined}
    disallowedElements={referencePreview ? referenceHiddenElements : undefined} skipHtml={referencePreview || undefined}>{markdown}</Streamdown>;
  if (!slots) return content;
  return markdown.trim() ? <slotsContext.Provider value={slots}>{content}</slotsContext.Provider> : slots.afterAnswer(0);
}
