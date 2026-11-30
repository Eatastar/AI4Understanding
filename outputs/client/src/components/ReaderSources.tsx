import { t } from '../i18n/locale';
import { useContext, useMemo, useState, type ReactNode } from 'react';
import './reader-sources.css';
import type { Annotation, SubAnnotation } from '../domain/types';
import type { ReaderReport } from '../domain/reader-report';
import { boundParentTurn } from '../domain/sub-annotations';
import { citedPassages } from '../domain/answer-citations';
import { AnnotationActions } from './AnnotationActions';
import { MathMarkdown } from './MathMarkdown';
import { ReaderCitations } from './reader-citations';

const imageNote={sent:'已附选区原图',budget:'图片超出当前阅读预算，本次仅提供文字。',unsupported:'当前连接仅接收文字，公式排版请对照原页。',unavailable:'未能读取选区原图，本次仅提供文字。'};
export function CitedAnswer({ annotation, report, answer, children }: {
  annotation: Annotation; report?: ReaderReport; answer: string; children: ReactNode;
}) {
  const actions = useContext(AnnotationActions);
  // Only older answers have saved citation IDs. Show the text they recorded.
  const refs = useMemo(() => report?.cited.length ? citedPassages(answer, report.cited) : [], [answer, report]);
  const legacy = report && refs.length > 0 ? {
    ids: report.cited, open: (id: string) => actions?.openSource?.(annotation, report, id),
  } : null;
  return <>
    <ReaderCitations.Provider value={legacy}>{children}</ReaderCitations.Provider>
    {report?.selectionImage && <p className="annotation-footnote">{t(imageNote[report.selectionImage])}</p>}
    {legacy && <details className="reader-sources">
      <summary>{t('回答引用')} · {refs.length}</summary>
      <ul>{refs.map(({id, quote}) => <li key={id + ':' + (quote ?? '')}>
        <button type="button" className="annotation-text-button" data-reader-source={id} onClick={() => legacy.open(id)}>{id} · {t('打开原文')}</button>
        {quote && <blockquote className="reader-reported-quote" dir="auto">{quote}</blockquote>}
      </li>)}</ul>
    </details>}
  </>;
}
export function AnswerHistory({annotation, renderFollowUps}:{annotation:Annotation; renderFollowUps?: (question: string, answer: string) => ReactNode}) {
  const [show,setShow]=useState(false);
  if (!annotation.answerRevisions?.length) return null;
  return <details className="reader-sources" onToggle={event=>setShow(event.currentTarget.open)}><summary>{t('历史回答')} · {annotation.answerRevisions.length}</summary>
    {show && annotation.answerRevisions.map((r,i)=><details key={i}><summary>{r.question||t('旧版回答')}</summary>
      <CitedAnswer annotation={annotation} report={r.contextReport} answer={r.answer}><MathMarkdown>{r.answer}</MathMarkdown></CitedAnswer>
      {renderFollowUps?.(r.question, r.answer)}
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
