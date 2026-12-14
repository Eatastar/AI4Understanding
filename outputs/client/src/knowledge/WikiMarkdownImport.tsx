import { useEffect, useId, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { FileUp, X } from 'lucide-react';
import { t } from '../i18n/locale';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { insertWikiMarkdown, pastedAnswer, wikiMarkdownLimit } from './wiki-markdown';

export function WikiMarkdownImport({ editor, newEntry, initialText, onCancel, onImport }: {
  editor: Editor; newEntry: boolean; initialText: string; onCancel: () => void; onImport: (title: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), file = useRef<HTMLInputElement>(null), label = useId();
  const [text, setText] = useState(initialText), [name, setName] = useState('');
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector('textarea')?.focus();
  }, []);
  const tooLarge = 'Markdown 超过 200 万字符，请分段导入。';
  async function read(input: File) {
    setError('');
    if (!/\.(md|markdown)$/iu.test(input.name)) { setError('请选择 UTF-8 编码的 .md 或 .markdown 文件。'); return; }
    if (input.size > wikiMarkdownLimit * 3 + 3) { setError(tooLarge); return; }
    setLoading(true);
    try {
      const value = new TextDecoder('utf-8', { fatal: true }).decode(await input.arrayBuffer());
      if (value.length > wikiMarkdownLimit) { setError(tooLarge); return; }
      if (!value.trim() || value.includes('\0')) throw Error('Invalid Markdown');
      setText(value);
      setName(input.name);
    } catch { setError('文件为空或无法读取，请检查 UTF-8 编码。'); }
    finally { setLoading(false); }
  }
  const apply = () => {
    if (loading || error || !text.trim()) return;
    if (text.length > wikiMarkdownLimit) { setError(tooLarge); return; }
    try {
      const result = insertWikiMarkdown(editor.view, text, newEntry, name);
      if (result) { onImport(result.title); return; }
    } catch { /* Keep the source in the dialog for correction. */ }
    setError('无法导入，请检查 Markdown 内容。');
  };
  return <dialog ref={dialog} className="wiki-import" aria-labelledby={label}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <header><h2 id={label}>{t('导入 Markdown')}</h2>
      <button type="button" className="wiki-action" onClick={onCancel} aria-label={t('取消')}><X size={17}/></button>
    </header>
    <div className="wiki-import-file">
      <input hidden ref={file} type="file" accept=".md,.markdown,text/markdown" onChange={event => {
        const selected = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (selected) void read(selected);
      }} />
      <button type="button" className="wiki-action" onClick={() => file.current?.click()} disabled={loading || !!text && !name}>
        <FileUp size={15}/>{t('选择 Markdown 文件')}</button>
      <span dir="auto" title={name}>{name}</span>
    </div>
    <textarea rows={10} aria-label={t('粘贴 AI 回答或 Markdown')} placeholder={t('粘贴 AI 回答或 Markdown')} dir="auto" spellCheck={false}
      value={text} disabled={loading} onChange={e => { setText(e.target.value); setName(''); setError(''); }}
      onPaste={e => {
        const md = pastedAnswer(e.clipboardData, e.currentTarget.ownerDocument);
        if (!md) return;
        e.preventDefault();
        e.currentTarget.setRangeText(md, e.currentTarget.selectionStart, e.currentTarget.selectionEnd, 'end');
        setText(e.currentTarget.value); setName(''); setError('');
      }} />
    {error && <p role="alert" className="recovery-message">{t(error)}</p>}
    <footer>
      <button type="button" className="wiki-action" onClick={onCancel}>{t('取消')}</button>
      <button type="button" className="wiki-action wiki-action-primary" disabled={loading || !!error || !text.trim()}
        {...confirmShortcut} onClick={apply}>{t(newEntry ? '导入为新条目' : '插入当前段落后')}</button>
    </footer>
  </dialog>;
}
