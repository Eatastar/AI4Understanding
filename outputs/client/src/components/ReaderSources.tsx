import { t } from '../i18n/locale';
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import './reader-sources.css';
import type { Annotation, DocumentAttachment, SubAnnotation } from '../domain/types';
import type { ReaderReport, SourceUse } from '../domain/reader-report';
import { boundParentTurn } from '../domain/sub-annotations';
import { readerIndex, type SourceBlock } from '../domain/reader-evidence';
import { citationExcerpt, citedPassages, type AnswerCitation } from '../domain/answer-citations';
import { SourceExcerpt } from './SourceExcerpt';
import { AnnotationActions } from './AnnotationActions';
import { MathMarkdown } from './MathMarkdown';
import { ReaderCitations } from './reader-citations';

const labels:Record<SourceUse,string>={focus:'选区',condition:'前置条件',proof:'证明原文',nearby:'邻段',expanded:'扩大核查范围'};
const imageNote={sent:'已附选区原图',budget:'图片超出当前阅读预算，本次仅提供文字。',unsupported:'当前连接仅接收文字，公式排版请对照原页。',unavailable:'未能读取选区原图，本次仅提供文字。'};
export function CitedAnswer({ annotation, report, answer, children }: {
  annotation: Annotation; report?: ReaderReport; answer: string; children: ReactNode;
}) {
  const actions = useContext(AnnotationActions);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<AnswerCitation>();
  const panelId = useId();
  const refs = useMemo(() => report?.cited.length ? citedPassages(answer, report.cited) : [], [answer, report]);
  const doc = open && report && refs.length ? actions?.sourceDocument?.(annotation, report) : undefined;
  const index = doc && readerIndex(doc);
  const current = index?.version === report?.documentVersion ? index : undefined;
  if (!report) return <>{children}</>;
  function show(id: string, quote?: string) {
    setSelected({ id, quote });
    setOpen(true);
  }
  const unit = doc && doc.kind !== 'pdf' ? '章节' : '页';
  return <>
    <ReaderCitations.Provider value={{ ids: report.cited, open: show }}>{children}</ReaderCitations.Provider>
    {report.selectionImage && <p className="annotation-footnote">{t(imageNote[report.selectionImage])}</p>}
    {refs.length > 0 && <details className="reader-sources" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>{t('回答引用')} · {refs.length}</summary>
      {open && <>
        {!current && <p>{t('原文版本已变化或不可访问。')}</p>}
        <ul>{refs.map(({ id, quote }) => {
          const block = current?.byId.get(id);
          const source = report.sources.find(s => s.id === id);
          const active = selected?.id === id && selected.quote === quote;
          return <li key={id + ':' + (quote ?? '')}>
            <button type="button" className="annotation-text-button reader-source-toggle" data-reader-source={id}
              aria-expanded={active} aria-controls={active ? panelId : undefined} onClick={() => active ? setSelected(undefined) : show(id, quote)}>
              {id}{block && <> · {unit} {block.page}{!block.label.startsWith('¶') ? ' · ' + block.label : ''}</>}{source ? ' · ' + t(labels[source.use]) : ''}
              {quote?.trim() && !active && <span className="reader-source-short-quote">{t('模型引文')} · {quote}</span>}
            </button>
            {active && <SourceDisclosure id={panelId} document={doc} block={block} color={annotation.color} citation={selected}
              onPage={() => actions?.openSource?.(annotation, report, id, quote)}/>}
          </li>;
        })}</ul>
      </>}
    </details>}
  </>;
}
function SourceDisclosure({ id, document, block, color, citation, onPage }: {
  id: string; document?: DocumentAttachment; block?: SourceBlock; color: string; citation: AnswerCitation; onPage(): void;
}) {
  const [whole, setWhole] = useState(false);
  const quote = citation.quote?.trim();
  const preview = useMemo(() => block && citationExcerpt(block.text, quote), [block, quote]);
  const region = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const page = block && document?.pages.find(p => p.pageNumber === block.page && p.versionId === block.versionId);
  function revealInCard() {
    const panel = region.current;
    const card = panel?.closest<HTMLElement>('.annotation-card-scroll, .sub-annotation-scroll');
    if (!panel || !card) return;
    const box = panel.getBoundingClientRect(), frame = card.getBoundingClientRect();
    if (box.top < frame.top || box.bottom > frame.bottom) {
      card.scrollTop += box.top - frame.top - Math.max(0, (frame.height - box.height) / 2);
    }
  }
  function revealMark() {
    const pane = viewport.current;
    const first = pane?.querySelector('.pdf-highlight-box, .source-excerpt-text mark');
    if (!pane || !first) return;
    const box = first.getBoundingClientRect(), frame = pane.getBoundingClientRect();
    if (box.height && (box.top < frame.top || box.bottom > frame.bottom)) pane.scrollTop += box.top - frame.top - pane.clientHeight / 3;
    const strip = first.closest('.source-pdf-scroll') ?? pane;
    const area = strip.getBoundingClientRect();
    if (box.width && (box.left < area.left || box.right > area.right)) strip.scrollLeft += box.left - area.left - strip.clientWidth / 4;
  }
  useLayoutEffect(() => {
    setWhole(false);
    revealInCard();
  }, [citation]);
  useLayoutEffect(revealMark, [preview, whole]);
  return <div id={id} ref={region} className="reader-citation-passage" role="region" aria-label={t('查看原文')}>
    {!preview && (quote ? <>
      <p className="annotation-footnote">{t('模型给出的引文（未在原文核实）')}</p>
      <blockquote className="reader-reported-quote" dir="auto">{quote}</blockquote>
    </> : <p className="annotation-footnote">{t('仅定位到段落')}</p>)}
    {block && document && <>
      {(preview || whole) && <div className="reader-source-excerpt" ref={viewport} onLoadCapture={() => { revealMark(); revealInCard(); }}>
        <SourceExcerpt document={document} page={page} start={block.start + (whole ? 0 : preview!.start)}
          text={whole ? block.text : preview!.text} marks={whole ? preview?.fullMarks : preview!.marks} color={color}/>
      </div>}
      <button type="button" className="annotation-text-button" aria-expanded={whole} onClick={() => setWhole(!whole)}>{t(whole ? '收起整段' : '查看整段')}</button>
      <button type="button" className="annotation-text-button" onClick={onPage}>{t(document.kind === 'pdf' ? '打开原页' : '打开原文')}</button>
    </>}
  </div>;
}
export function AnswerHistory({annotation}:{annotation:Annotation}) {
  const [show,setShow]=useState(false);
  if (!annotation.answerRevisions?.length) return null;
  return <details className="reader-sources" onToggle={event=>setShow(event.currentTarget.open)}><summary>{t('历史回答')} · {annotation.answerRevisions.length}</summary>
    {show && annotation.answerRevisions.map((r,i)=><details key={i}><summary>{r.question||t('旧版回答')}</summary>
      <CitedAnswer annotation={annotation} report={r.contextReport} answer={r.answer}><MathMarkdown>{r.answer}</MathMarkdown></CitedAnswer>
    </details>)}
  </details>;
}
export function BranchSource({annotation,child}:{annotation:Annotation;child:SubAnnotation}) {
  const actions=useContext(AnnotationActions);
  const parent=boundParentTurn(annotation,child);
  const [text,setText]=useState(child.feedback?.text??'');
  return <>
    {parent.version!=='current' && <details className="reader-sources"><summary>{t(parent.version==='old'?'划选时的旧版回答':'历史选区 · 仅可恢复已保存的摘录')}</summary><MathMarkdown>{parent.answer}</MathMarkdown></details>}
    {actions?.feedback && <details className="reader-sources"><summary>{t('纠正这段回答')}</summary>
      <textarea aria-label={t("纠正这段回答")} value={text} onChange={e=>setText(e.target.value)} placeholder={t("用自己的话指出哪里需要改正")}/>
      <button type="button" className="annotation-text-button" disabled={!text.trim()} onClick={()=>actions.feedback?.(annotation,child.id,{kind:'dispute',text:text.trim()})}>{t('保存反馈')}</button>
      {child.feedback && <button type="button" className="annotation-text-button" onClick={()=>{actions.feedback?.(annotation,child.id,undefined);setText('');}}>{t('移除反馈')}</button>}
    </details>}
  </>;
}
