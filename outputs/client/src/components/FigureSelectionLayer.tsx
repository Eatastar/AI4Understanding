import { useEffect, useRef, useState } from 'react';
import { Circle, Pencil } from 'lucide-react';
import { t } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import type { Annotation } from '../domain/types';
import { coordinate, type FigureRect } from '../domain/figure';

const style = (rect: FigureRect) => ({ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` });
export function FigureSelectionLayer({ enabled, annotations, openedId, onSelect, onOpen }: { enabled: boolean; annotations: Annotation[]; openedId: string | null; onSelect: (rect: FigureRect) => void; onOpen: (id: string) => void }) {
  useLocale();
  const start = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const [selection, setSelection] = useState<FigureRect | null>(null);
  const [tooSmall, setTooSmall] = useState<{ left: number; top: number }>();
  const reset = () => { start.current = null; setSelection(null); setTooSmall(undefined); };
  useEffect(() => { if (!enabled) reset(); }, [enabled]);
  const figures = annotations.filter(annotation => annotation.figure && annotation.deletedAt === undefined);
  return <div className="figure-page-layer" aria-hidden={!enabled && !figures.length}>
    {!enabled && figures.map(annotation => {
      const note = annotation.mode === 'note';
      const rect = annotation.figure!.rect;
      const label = (note ? annotation.note : annotation.question)?.trim().slice(0, 100) || annotation.quote;
      return <div key={annotation.id} className={`figure-region${openedId === annotation.id ? ' is-open' : ''}`}
        data-figure-annotation={annotation.id} style={{ ...style(rect), borderColor: annotation.color }}>
        <button type="button" style={{ background: annotation.color }} title={label} aria-label={t('打开图片批注：{0}', [label])}
          className={`${rect.y < .05 ? (rect.y + rect.height <= .95 ? 'below' : 'inside') : ''} ${rect.x > .65 ? 'align-right' : ''}`}
          onClick={event => { event.stopPropagation(); onOpen(annotation.id); }}>
          {note ? <Pencil size={11} /> : <Circle size={11} />}{t(note ? '截图批注' : '图片问答')}
        </button>
      </div>;
    })}
    {enabled && <div className="figure-crop-layer" data-testid="figure-crop-layer" onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || start.current) return;
      event.preventDefault(); event.stopPropagation(); window.getSelection()?.removeAllRanges();
      setTooSmall(undefined);
      const r = event.currentTarget.getBoundingClientRect();
      const x = coordinate((event.clientX - r.left) / r.width), y = coordinate((event.clientY - r.top) / r.height);
      start.current = { x, y, pointerId: event.pointerId };
      setSelection({ x, y, width: 0, height: 0 }); if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={event => {
      const first = start.current;
      if (first?.pointerId !== event.pointerId) return;
      event.preventDefault(); event.stopPropagation();
      setSelection(crop(first, event));
    }} onPointerUp={event => {
      const first = start.current;
      if (first?.pointerId !== event.pointerId) return;
      event.preventDefault(); event.stopPropagation();
      const rect = crop(first, event), r = event.currentTarget.getBoundingClientRect();
      reset();
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      if (rect.width * r.width < 25 || rect.height * r.height < 25) {
        setTooSmall({ left: event.clientX - r.left, top: event.clientY - r.top }); return;
      }
      onSelect(rect);
    }} onClick={event => { event.preventDefault(); event.stopPropagation(); }}
      onLostPointerCapture={event => { if (start.current?.pointerId === event.pointerId) reset(); }}
      onPointerCancel={event => { if (start.current?.pointerId === event.pointerId) reset(); }}>
      {selection && <div className="figure-crop-rectangle" style={style(selection)} />}
      {tooSmall && <span className="figure-crop-hint" role="status"
        style={{ left: `clamp(0px, ${tooSmall.left}px - 100px, 100% - 200px)`, top: `clamp(0px, ${tooSmall.top}px - 42px, 100% - 42px)` }}>
        {t('请拖出更大的图片选区。')}
      </span>}
    </div>}
  </div>;
}

function crop(first: Pick<FigureRect, 'x' | 'y'>, event: React.PointerEvent<HTMLDivElement>): FigureRect {
  const r = event.currentTarget.getBoundingClientRect();
  const x = coordinate((event.clientX - r.left) / r.width), y = coordinate((event.clientY - r.top) / r.height);
  return { x: Math.min(first.x, x), y: Math.min(first.y, y), width: Math.abs(first.x - x), height: Math.abs(first.y - y) };
}
