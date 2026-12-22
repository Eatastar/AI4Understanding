import { useEffect, useRef, type ClipboardEvent } from 'react';
import { X } from 'lucide-react';
import { t } from '../i18n/locale';

const mac = () => /Mac|iPhone|iPad/.test(navigator.platform);
const editable = (target: EventTarget | null) => target instanceof HTMLElement &&
  (target.isContentEditable || !!target.closest('input,textarea,select,[role=textbox],[contenteditable]'));

export function PasteShortcuts() {
  return <div className="paste-shortcuts">
    <div>{t('粘贴精读')}<kbd dir="ltr">{mac() ? '⌘ + ⌥ + V' : 'Ctrl + Alt + V'}</kbd></div>
    <div>{t('工作台非输入区域')}<kbd dir="ltr">{mac() ? '⌘ + V' : 'Ctrl + V'}</kbd></div>
  </div>;
}

export function usePasteReading(home: boolean, enabled: boolean, read: () => void, receive: (text: string) => void) {
  useEffect(() => {
    if (!enabled) return;
    const available = (e: Event) => !e.defaultPrevented && document.hasFocus() && !document.querySelector('dialog[open]');
    const key = (e: KeyboardEvent) => {
      if (!available(e) || e.isComposing || e.repeat || e.shiftKey || !e.altKey || e.code !== 'KeyV' ||
          (mac() ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) || e.getModifierState('AltGraph')) return;
      e.preventDefault();
      read();
    };
    // The ordinary paste event is only used on the home surface. In particular
    // this never polls the clipboard or consumes the editor's own paste.
    const paste = (e: globalThis.ClipboardEvent) => {
      if (!home || !available(e) || editable(e.target) || editable(document.activeElement)) return;
      e.preventDefault();
      receive(e.clipboardData?.getData('text/plain') ?? '');
    };
    window.addEventListener('keydown', key);
    if (home) document.addEventListener('paste', paste);
    return () => { window.removeEventListener('keydown', key); document.removeEventListener('paste', paste); };
  }, [enabled, home, read, receive]);
}

export function PasteFallback({ close, receive }: { close: () => void; receive: (value: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal(); el.querySelector('textarea')?.focus();
    return () => el.close();
  }, []);
  const paste = (e: ClipboardEvent) => { e.preventDefault(); close(); receive(e.clipboardData.getData('text/plain')); };
  return <dialog className="settings-dialog paste-fallback" aria-label={t('粘贴精读')} ref={dialog} onCancel={close}>
    <header className="dialog-header"><h2>{t('粘贴精读')}</h2><button type="button" className="icon-button" aria-label={t('关闭')} onClick={close}><X size={18}/></button></header>
    <textarea rows={4} aria-label={t('在此粘贴文本即可开始阅读')} placeholder={t('在此粘贴文本即可开始阅读')} onPaste={paste}/>
  </dialog>;
}
