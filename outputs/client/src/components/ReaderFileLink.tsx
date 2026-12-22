import { useCallback, useEffect, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { t } from '../i18n/locale';
import { savedDocument, readSavedDocument, reconnectDocument } from '../adapters/storage';
import type { DocumentAttachment } from '../domain/types';

/** Share the same source check across formats. Keep the opened, verified PDF or
 * ebook mounted on reconnection, including any selection or unsaved note. */
export function useReaderFile(source: DocumentAttachment) {
  const { id, kind } = source;
  const [issue, setIssue] = useState<{ reason: 'missing' | 'changed'; backup: boolean }>();
  const [retry, setRetry] = useState(0);
  const read = useCallback(async (signal: AbortSignal) => {
    const saved = await savedDocument(id);
    if (kind === 'text' && !saved?.link) return;
    const { bytes, issue } = await readSavedDocument(saved);
    signal.throwIfAborted();
    setIssue(issue ? { reason: issue, backup: !!bytes } : undefined);
    return bytes;
  }, [id, kind]);
  useEffect(() => {
    if (kind !== 'text') return;
    const controller = new AbortController();
    void read(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [read, kind]);
  useEffect(() => {
    if (!issue) return;
    const onRelink = (event: Event) => {
      if ((event as CustomEvent).detail !== id) return;
      setIssue(undefined);
      if (!issue.backup) setRetry(value => value + 1);
    };
    window.addEventListener('learn:file-reconnected', onRelink);
    return () => window.removeEventListener('learn:file-reconnected', onRelink);
  }, [id, issue]);
  const notice = issue && <FileNotice source={source} changed={issue.reason === 'changed'} backup={issue.backup} />;
  return { read, retry, notice };
}

export function FileNotice({ source, changed, backup, onStartupRelink }: { source: DocumentAttachment; changed?: boolean; backup?: boolean; onStartupRelink?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  async function select(file: File) {
    setBusy(true); setFailed(false);
    try {
      if (await reconnectDocument(source.id, file) !== 'linked') setFailed(true);
      else onStartupRelink?.();
    }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <div className="reader-file-link" role="status">
    <span>{onStartupRelink ? <bdi>{source.name}</bdi> : changed ? t('原文件已更改。') : t('未找到原文件。')}{' '}
      {backup ? t('正在阅读原版备份。') : t('批注和引用已保留。')}
      {failed && <strong> {t('无法核对，请选择内容完全相同的原件。')}</strong>}
    </span>
    <button type="button" disabled={busy} onClick={() => input.current?.click()}><Link2 size={14} />{t('重新关联原件')}</button>
    <input hidden ref={input} type="file" accept={source.kind === 'text' ? '.txt,.md,.markdown' : '.' + source.kind}
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void select(file); }} />
  </div>;
}
