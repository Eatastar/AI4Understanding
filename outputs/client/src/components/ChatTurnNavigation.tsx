import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import type { RefObject } from 'react';
import { ArrowUpRight, ListTree, Trash2, X } from 'lucide-react';
import type { Conversation } from '../domain/types';
import { chatTurns, chatTurnSelection } from '../domain/chat-turns';
import { t } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import './chat-turns.css';

export function ChatTurnNavigation({ conversation, viewport, visible, disabled, onJump, onDelete, onSummarize }: {
  conversation: Conversation; viewport: RefObject<HTMLDivElement | null>; visible: boolean; disabled: boolean;
  onJump: (id: string) => void; onDelete: (ids: string[]) => Promise<void>;
  onSummarize?: (ids: string[]) => void;
}) {
  useLocale();
  const turns = useMemo(() => chatTurns(conversation.messages), [conversation.messages]);
  const key = turns.flatMap(turn => turn.messageIds).join(':');
  const [active, setActive] = useState(''), [mode, setMode] = useState<'browse' | 'manage' | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [review, setReview] = useState<{ ids: string[]; page: number }>();
  const [page, setPage] = useState(0), [working, setWorking] = useState(false), [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (mode) dialog.current?.showModal(); }, [mode]);
  useEffect(() => {
    setReview(undefined);
    setSelected(previous => { const next = new Set([...previous].filter(id => turns.some(turn => turn.id === id))); return next.size === previous.size ? previous : next; });
  }, [key]);
  useEffect(() => {
    const root = viewport.current; if (!visible || !root || !turns.length) return;
    const index = new Map(turns.flatMap((turn, i) => turn.messageIds.map(id => [id, i] as const)));
    const seen = new Map<Element, number>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const i = index.get((entry.target as HTMLElement).dataset.messageId || '');
        if (entry.isIntersecting && i !== undefined) seen.set(entry.target, i); else seen.delete(entry.target);
      }
      if (seen.size) setActive(turns[Math.min(...seen.values())].id);
    }, { root });
    root.querySelectorAll('[data-chat-message]').forEach(element => observer.observe(element));
    return () => observer.disconnect();
  }, [key, visible, viewport]);
  const close = () => { if (!working) { setMode(null); setSelected(new Set()); setReview(undefined); setError(''); setPage(0); } };
  const selectAll = () => setSelected(new Set(turns.map(turn => turn.id)));
  const selectedTurns = turns.filter(turn => selected.has(turn.id));
  const pages = Math.max(1, Math.ceil(turns.length / 40)), currentPage = Math.min(page, pages - 1);
  // Previewing "clear chat" must not replace the user's selection or include later messages.
  const reviewTurns = (items: typeof turns) => {
    setReview({ ids: items.map(turn => turn.id), page: 0 });
    setError('');
  };
  const reviewIds = useMemo(() => new Set(review?.ids), [review?.ids]);
  const targets = review ? turns.filter(turn => reviewIds.has(turn.id)) : [];
  const impact = review && targets.length === review.ids.length && targets.length
    ? chatTurnSelection(conversation, review.ids) : undefined;
  const toggle = (id: string) => setSelected(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const remove = async () => {
    if (disabled || working || !review || !impact) return;
    setWorking(true); setError('');
    try { await onDelete(review.ids); setMode(null); setReview(undefined); setSelected(new Set()); setPage(0); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '操作未完成，请重试。'); }
    finally { setWorking(false); }
  };
  if (!visible || !turns.length) return null;
  return <>
    <nav className="chat-turn-rail" aria-label={t('对话跳转')}>
      <button type="button" className="chat-turn-menu icon-button" aria-label={t('对话目录与管理')} title={t('对话目录与管理')} onClick={() => setMode('browse')}><ListTree size={17} /></button>
      <div className="chat-turn-markers">{turns.map((turn, i) => <button key={turn.id} type="button" className="chat-turn-marker" aria-current={active === turn.id ? 'step' : undefined} aria-label={t('跳转第 {0} 轮：{1}', [i + 1, turn.preview])} title={`${i + 1}. ${turn.preview}`} onClick={() => onJump(turn.targetId)}><span /></button>)}</div>
    </nav>
    {mode && <dialog ref={dialog} className="settings-dialog chat-turn-dialog" aria-labelledby="chat-turns-title" onCancel={event => { event.preventDefault(); close(); }}>
      <header className="dialog-header"><div><h2 id="chat-turns-title">{t('对话目录与管理')}</h2><p>{t('按提问开头查找，跳转到对应回答，或选择多轮一起删除。')}</p></div><button type="button" className="icon-button" aria-label={t('关闭')} disabled={working} onClick={close}><X size={18} /></button></header>
      <div className="chat-turn-tools">{mode === 'manage' ? <label><input type="checkbox" checked={selected.size === turns.length} onChange={() => selected.size === turns.length ? setSelected(new Set()) : selectAll()} disabled={disabled} />{t('全选全部 {0} 轮', [turns.length])}</label> : <span>{t('共 {0} 轮对话', [turns.length])}</span>}<button type="button" className="secondary-button" disabled={disabled} onClick={() => { setMode(mode === 'browse' ? 'manage' : 'browse'); setPage(0); }}>{t(mode === 'browse' ? '选择多轮' : '返回目录')}</button></div>
      <div className="chat-turn-list">{turns.slice(currentPage * 40, (currentPage + 1) * 40).map(turn => {
        const number = turns.indexOf(turn) + 1;
        return <div className="chat-turn-row" key={turn.id}>
          {mode === 'manage' && <input type="checkbox" checked={selected.has(turn.id)} disabled={disabled} aria-label={t('选择第 {0} 轮', [number])} onChange={() => toggle(turn.id)} />}
          <span className="chat-turn-number">{number}</span>
          <button type="button" className="chat-turn-preview" disabled={working} title={turn.preview} aria-pressed={mode === 'manage' ? selected.has(turn.id) : undefined} onClick={() => { if (mode === 'manage') toggle(turn.id); else { close(); onJump(turn.targetId); } }}>{turn.preview || t('没有文字的问题')} <ArrowUpRight size={14} /></button>
        </div>;
      })}</div>
      {pages > 1 && <nav className="chat-turn-pagination" aria-label={t('对话目录翻页')}><button type="button" className="secondary-button" disabled={working || !currentPage} onClick={() => setPage(currentPage - 1)}>{t('上一页')}</button><span>{currentPage + 1} / {pages}</span><button type="button" className="secondary-button" disabled={working || currentPage === pages - 1} onClick={() => setPage(currentPage + 1)}>{t('下一页')}</button></nav>}
      <footer className="chat-turn-footer">{mode === 'manage' ? <>
        <button type="button" className="chat-turn-clear" disabled={disabled} onClick={() => reviewTurns(turns)}>{t('清空本次聊天')}</button>
        <span>{t('已选 {0} 轮', [selectedTurns.length])}</span>
        {onSummarize && !!selectedTurns.length && <button type="button" className="secondary-button" disabled={disabled} onClick={() => { const ids = selectedTurns.map(turn => turn.id); close(); onSummarize(ids); }}>{t('总结到批注')}</button>}
        <button type="button" className="danger-button" disabled={disabled || !selectedTurns.length} onClick={() => reviewTurns(selectedTurns)}><Trash2 size={14} />{t('删除所选')}</button>
      </> : <button type="button" className="secondary-button" onClick={close}>{t('关闭')}</button>}</footer>
      {review && <ConfirmDialog title={t('确认删除所选对话？')} busy={working} disabled={disabled || !impact}
        action={t(working ? '正在删除…' : '确认删除 {0} 轮', [review.ids.length])} error={error && t(error)}
        onCancel={() => { setReview(undefined); setError(''); }} onConfirm={() => void remove()}>
        <p>{t('请核对问题开头。将删除所选问题、回答和所有回答版本，此操作不进入回收站。')}</p>
        <div className="chat-turn-list" key={review.page}>{targets.slice(review.page * 40, (review.page + 1) * 40).map(turn =>
          <div className="chat-turn-row" key={turn.id}>
            <span className="chat-turn-number">{turns.indexOf(turn) + 1}</span>
            <span dir="auto">{turn.preview || t('没有文字的问题')}</span>
          </div>)}</div>
        {targets.length > 40 && <nav className="chat-turn-pagination" aria-label={t('对话目录翻页')}>
          <button type="button" className="secondary-button" disabled={working || !review.page} onClick={() => setReview({ ...review, page: review.page - 1 })}>{t('上一页')}</button>
          <span>{review.page + 1} / {Math.ceil(targets.length / 40)}</span>
          <button type="button" className="secondary-button" disabled={working || (review.page + 1) * 40 >= targets.length} onClick={() => setReview({ ...review, page: review.page + 1 })}>{t('下一页')}</button>
        </nav>}
        <p>{t('将删除 {0} 轮对话；PDF 文件及其原文批注保留。', [review.ids.length])}</p>
        {!!impact?.annotationIds.size && <p>{t('所选回答上的 {0} 条批注也会删除。', [impact.annotationIds.size])}</p>}
        {!!impact?.referenceCount && <p>{t('后续聊天中对本轮内容的文字和批注引用也会移除。')}</p>}
        <p>{t('以前的自动备份和导出备份仍可能保留这些内容。')}</p>
      </ConfirmDialog>}
    </dialog>}
  </>;
}
