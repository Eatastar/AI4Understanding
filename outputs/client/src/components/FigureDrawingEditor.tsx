import { t } from '../i18n/locale';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { useLocale } from '../i18n/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { Check, Circle, Eraser, Pencil, Redo2, Undo2, X } from 'lucide-react';
import { compactFigureStroke as compactStroke, coordinate, MAX_STROKES, STROKE_COLORS, validateFigureStrokes as validateStrokes, type FigurePoint as Point, type FigureStroke as Stroke } from '../domain/figure';
import { NativeSelect } from './NativeSelect';

export function StrokeOverlay({ strokes, width, height }: { strokes: readonly Stroke[]; width: number; height: number }) {
  return <svg className="stroke-overlay" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">{strokes.map((stroke, i) => stroke.tool === 'ellipse' ? <ellipse key={i} cx={(stroke.points[0].x + stroke.points.at(-1)!.x) * width / 2} cy={(stroke.points[0].y + stroke.points.at(-1)!.y) * height / 2} rx={Math.abs(stroke.points[0].x - stroke.points.at(-1)!.x) * width / 2} ry={Math.abs(stroke.points[0].y - stroke.points.at(-1)!.y) * height / 2} fill="none" stroke={stroke.color} strokeWidth={stroke.width * width} /> : <polyline key={i} points={stroke.points.map(point => `${point.x * width},${point.y * height}`).join(' ')} fill="none" stroke={stroke.color} strokeWidth={stroke.width * width} strokeLinecap="round" strokeLinejoin="round" />)}</svg>;
}
export function DrawingEditor({ src, width, height, initial, onSave, onClose }: { src: string; width: number; height: number; initial: readonly Stroke[]; onSave: (strokes: Stroke[]) => void; onClose: () => void }) {
  useLocale();
  const dialog = useRef<HTMLDialogElement>(null), area = useRef<HTMLDivElement>(null), live = useRef<Stroke | null>(null);
  // Keep only this dialog's edits. Frames share the same immutable strokes, including after Clear.
  const [history, setHistory] = useState(() => ({
    frames: Array.from({ length: initial.length + 1 }, (_, i) => initial.slice(0, i)), index: initial.length,
  }));
  const strokes = history.frames[history.index];
  const record = (next: Stroke[]) => {
    validateStrokes(next);
    const frames = [...history.frames.slice(0, history.index + 1), next].slice(-MAX_STROKES - 1);
    setHistory({ frames, index: frames.length - 1 }); setError('');
  };
  const step = (delta: number) => {
    if (live.current) return;
    setHistory(h => ({ ...h, index: Math.min(h.frames.length - 1, Math.max(0, h.index + delta)) }));
    setError('');
  };
  const [current, setCurrent] = useState<Stroke | null>(null);
  const [tool, setTool] = useState<'pen' | 'ellipse'>('ellipse');
  const [color, setColor] = useState(STROKE_COLORS[0]);
  const [lineWidth, setLineWidth] = useState(.004);
  const [size, setSize] = useState({ width: 800, height: 500 });
  const [error, setError] = useState('');
  // Clicking Clear or the last Undo disables the focused button. Keep shortcuts in the dialog.
  useLayoutEffect(() => {
    if (dialog.current?.open && (document.activeElement === document.body || document.activeElement?.matches('button:disabled')))
      dialog.current.querySelector<HTMLButtonElement>('.drawing-tool-group [aria-pressed=true]')?.focus({ preventScroll: true });
  }, [history]);
  const saveEdits = useRef(() => {});
  saveEdits.current = () => { validateStrokes(strokes); onSave(strokes); };
  useEffect(() => {
    const save = () => saveEdits.current();
    document.addEventListener('learn:save-edits', save);
    return () => document.removeEventListener('learn:save-edits', save);
  }, []);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLButtonElement>('.drawing-tool-group [aria-pressed=true]')?.focus();
    return () => element?.close();
  }, []);
  useEffect(() => {
    const element = area.current; if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth - 36, height: element.clientHeight - 36 })); observer.observe(element); return () => observer.disconnect();
  }, []);
  const displayWidth = Math.max(1, Math.min(size.width, size.height * width / height));
  const point = (event: PointerEvent<HTMLDivElement>): Point => { const rect = event.currentTarget.getBoundingClientRect(); return { x: coordinate((event.clientX - rect.left) / rect.width), y: coordinate((event.clientY - rect.top) / rect.height) }; };
  return <dialog ref={dialog} className="drawing-dialog" aria-label={t('圈画截图')}
    onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.metaKey === event.ctrlKey) return;
      if (event.code !== 'KeyZ' && event.code !== 'KeyY') return;
      event.preventDefault(); event.stopPropagation();
      step(event.code === 'KeyY' || event.shiftKey ? 1 : -1);
    }}>
    <header><div><Pencil size={18} /><strong>{t('圈画截图')}</strong></div>
      <button type="button" aria-label={t('取消圈画')} title={t('取消（Esc）')} onClick={onClose}><X size={20} /></button>
    </header>
    <div className="drawing-tools">
      <div className="drawing-tool-group">
        <button type="button" aria-pressed={tool === 'ellipse'} onClick={() => setTool('ellipse')}><Circle size={15} />{t('画圈')}</button>
        <button type="button" aria-pressed={tool === 'pen'} onClick={() => setTool('pen')}><Pencil size={15} />{t('画笔')}</button>
      </div>
      <div className="drawing-colors" role="group" aria-label={t('笔迹颜色')}>{STROKE_COLORS.map(value =>
        <button key={value} type="button" aria-label={t(value === STROKE_COLORS[0] ? '红色画笔' : value === STROKE_COLORS[1] ? '蓝色画笔' : '紫色画笔')}
          aria-pressed={color === value} onClick={() => setColor(value)}><span style={{ background: value }} /></button>)}
      </div>
      <label className="line-size">{t('粗细')}
        <NativeSelect wrapperClassName="drawing-width-select" aria-label={t('画笔粗细')} value={lineWidth} onChange={event => setLineWidth(Number(event.target.value))}>
          <option value={.0025}>{t('细')}</option><option value={.004}>{t('中')}</option><option value={.007}>{t('粗')}</option>
        </NativeSelect>
      </label>
      <span className="drawing-tool-spacer" />
      <button type="button" disabled={!!current || !history.index} onClick={() => step(-1)} aria-keyshortcuts="Control+Z Meta+Z"><Undo2 size={15} />{t('撤销')}</button>
      <button type="button" disabled={!!current || history.index === history.frames.length - 1} onClick={() => step(1)} aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Shift+Z"><Redo2 size={15} />{t('重做')}</button>
      <button type="button" disabled={!!current || !strokes.length} onClick={() => record([])}><Eraser size={15} />{t('清空')}</button>
    </div>
    <div className="drawing-area" ref={area}>
      <div className="drawing-stage" data-testid="drawing-stage" style={{ width: displayWidth, height: displayWidth * height / width }}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary || live.current) return;
          if (strokes.length >= MAX_STROKES) { setError('这张图已有 40 笔，请先撤销或清空。'); return; }
          event.preventDefault(); if (event.isTrusted) event.currentTarget.setPointerCapture(event.pointerId);
          const p = point(event); live.current = { tool, color, width: lineWidth, points: [p, p] }; setCurrent(live.current);
        }} onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if (!live.current) return; const p = point(event), previous = live.current.points.at(-1)!;
        if (Math.hypot(p.x - previous.x, p.y - previous.y) < .001) return;
        if (live.current.tool === 'ellipse') live.current = { ...live.current, points: [live.current.points[0], p] };
        else { const points = [...live.current.points, p]; live.current = { ...live.current, points: points.length > 512 ? compactStroke({ ...live.current, points }).points : points }; }
        setCurrent(live.current);
      }} onPointerUp={event => {
        const stroke = live.current; if (!stroke || !event.currentTarget.hasPointerCapture(event.pointerId)) return; const p = point(event);
        live.current = null; setCurrent(null); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        const complete = compactStroke({ ...stroke, points: stroke.tool === 'ellipse' ? [stroke.points[0], p] : [...stroke.points, p] });
        const a = complete.points[0], b = complete.points.at(-1)!;
        if (complete.tool === 'ellipse' && (Math.abs(a.x - b.x) < .004 || Math.abs(a.y - b.y) < .004)) return;
        if (complete.tool === 'pen' && complete.points.every(point => Math.hypot(point.x - a.x, point.y - a.y) < .003)) return;
        try { record([...strokes, complete]); } catch (e) { setError((e as Error).message); }
      }} onLostPointerCapture={() => { live.current = null; setCurrent(null); }}>
        <img src={src} alt={t('用于圈画的原始配色图片')} draggable={false} />
        <StrokeOverlay strokes={current ? [...strokes, current] : strokes} width={width} height={height} />
      </div>
    </div>
    <footer>
      <div><span>{t('{0} 笔圈画', [strokes.length])}</span>
        <small role="status">{t(error || '圈画仅保存在批注中，不修改原文。')}</small>
      </div>
      <button type="button" className="drawing-cancel" onClick={onClose}>{t('取消')}</button>
      <button type="button" className="drawing-save" disabled={!!current} {...confirmShortcut} onClick={() => saveEdits.current()}><Check size={15} />{t('保留圈画')}</button>
    </footer>
  </dialog>;
}
