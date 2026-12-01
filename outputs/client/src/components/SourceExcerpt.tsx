import { useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { DocumentAttachment, DocumentPage } from '../domain/types';
import type { FigureRect } from '../domain/figure';
import type { CitationRange } from '../domain/answer-citations';
import { readPdfExcerpt, type OpenReaderPdf } from '../adapters/pdf-excerpt';
import { sourceFormulas, type SourceFormula } from '../adapters/source-math';
import { t } from '../i18n/locale';
import { AnnotationActions } from './AnnotationActions';
import './source-excerpt.css';

function excerptText(text: string, formulas: SourceFormula[], marks: readonly CitationRange[]) {
  const nodes: ReactNode[] = [];
  const plain = (start: number, end: number) => {
    let cursor = start;
    for (const [from,to] of marks) {
      const lo = Math.max(from, start), hi = Math.min(to, end);
      if (lo >= hi) continue;
      nodes.push(text.slice(cursor, lo), <mark key={lo}>{text.slice(lo, hi)}</mark>);
      cursor = hi;
    }
    if (cursor < end) nodes.push(text.slice(cursor, end));
  };
  let at = 0;
  for (const formula of formulas) {
    plain(at, formula.start);
    const covered = marks.some(([from,to]) => from <= formula.start && to >= formula.end);
    if (!covered && marks.some(([from,to]) => from < formula.end && to > formula.start)) {
      // A KaTeX element cannot color a substring of its source accurately.
      plain(formula.start, formula.end);
    } else {
      const Tag = covered ? 'mark' : 'span';
      nodes.push(<Tag key={formula.start} className="source-formula" dangerouslySetInnerHTML={{ __html: formula.html }} />);
    }
    at = formula.end;
  }
  plain(at, text.length);
  return <span className="source-excerpt-text">{nodes}</span>;
}

interface ExcerptProps {
  text: string;
  document?: DocumentAttachment;
  page?: DocumentPage;
  start?: number;
  marks?: readonly CitationRange[];
  color?: string;
}

export function SourceExcerpt({ text, document: source, page, start, marks, color }: ExcerptProps) {
  const reader = useContext(AnnotationActions)?.readerPdf;
  const formulas = useMemo(() => sourceFormulas(text), [text]);
  const formatted = excerptText(text, formulas, marks ?? []);
  if ((!marks?.length && formulas.length) || !reader || !page || source?.kind !== 'pdf' || reader.documentId !== source.id) return formatted;
  return <PdfExcerpt reader={reader} page={page} text={text} start={start} marks={marks} color={color}>{formatted}</PdfExcerpt>;
}

function PdfExcerpt({ reader, page, text, start, marks, color, children }: Omit<ExcerptProps, 'document' | 'page'> & { reader: OpenReaderPdf; page: DocumentPage; children: ReactNode }) {
  const request = useMemo(() => ({ reader, page, text, start, marks }), [reader, page, text, start, marks]);
  const [preview, setPreview] = useState<{ request: typeof request; url: string; width: number; marks: FigureRect[] }>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void readPdfExcerpt(request.reader, request.page, request.text, request.start, request.marks, controller.signal).then(result => {
      if (!result || controller.signal.aborted || (request.marks?.length && !result.marks.length)) return;
      url = URL.createObjectURL(result.image.blob);
      setPreview({ request, url, width: result.width, marks: result.marks });
    }).catch(() => { /* Saved text remains readable if the original cannot be rendered. */ });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [request]);
  if (preview?.request !== request) return <>{children}</>;
  const scaledWidth = (pixels: number) => `calc(var(--source-preview-em, 14px) * ${pixels / 14})`;
  return <>
    <div className="source-pdf-scroll"><div className="source-pdf-fragment" style={{ width: scaledWidth(preview.width * 4 / 3), maxWidth: preview.marks.length ? '100%' : `max(100%, ${scaledWidth(preview.width)})` }}>
      <img alt={text} src={preview.url} draggable={false} />
      {preview.marks.length > 0 && <div aria-hidden="true" className="pdf-highlight-layer source-excerpt-highlight" style={{ color }}>
        {preview.marks.map((box, i) => <span className="pdf-highlight-box" key={i} style={{ left: box.x * 100 + '%', top: box.y * 100 + '%', width: box.width * 100 + '%', height: box.height * 100 + '%' }} />)}
      </div>}
    </div></div>
    <details className="source-extracted-text"><summary>{t('提取文字')}</summary>{children}</details>
  </>;
}
