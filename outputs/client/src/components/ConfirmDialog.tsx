import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FilePenLine, Trash2 } from 'lucide-react';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { t } from '../i18n/locale';
import './confirm-dialog.css';

type Confirmation = {
  title: string;
  action: string;
  children: ReactNode;
  discard?: boolean;
  annotationId?: string;
};

type Props = Confirmation & {
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
  disabled?: boolean;
  error?: string;
  className?: string;
};

/** Keep the underlying editor mounted. Only this dialog owns focus and Escape. */
export function ConfirmDialog({ title, action, children, discard, annotationId, onCancel, onConfirm, busy, disabled, error, className }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const id = useId();
  const Icon = discard ? FilePenLine : Trash2;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);
  return createPortal(<dialog ref={ref} className={'action-confirm ' + (className ?? '')} role="alertdialog"
    data-annotation-removal={annotationId}
    aria-modal="true" aria-labelledby={id} aria-describedby={id + '-detail'} aria-busy={!!busy}
    onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onCancel();
    }}
    onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <div className="action-confirm-content">
      <div className="action-confirm-heading">
        <span aria-hidden="true"><Icon size={18} strokeWidth={1.8} /></span>
        <h2 id={id}>{title}</h2>
      </div>
      <div className="action-confirm-detail" id={id + '-detail'}>{children}</div>
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="action-confirm-buttons">
      <button ref={cancel} type="button" className="secondary-button" disabled={busy} onClick={onCancel}>{t('取消')}</button>
      <button type="button" className="danger-button" {...confirmShortcut} disabled={busy || disabled} onClick={onConfirm}>{action}</button>
    </div>
  </dialog>, document.body);
}

/** A request belongs to its screen. Closing the screen never approves it. */
export function useConfirmation() {
  const [request, setRequest] = useState<Confirmation>();
  const resolve = useRef<((confirmed: boolean) => void) | undefined>(undefined);
  const ask = useCallback((options: Confirmation) => new Promise<boolean>(done => {
    if (resolve.current) { done(false); return; }
    resolve.current = done;
    setRequest(options);
  }), []);
  const finish = (confirmed: boolean) => {
    const done = resolve.current;
    resolve.current = undefined;
    setRequest(undefined);
    done?.(confirmed);
  };
  useLayoutEffect(() => () => {
    resolve.current?.(false);
    resolve.current = undefined;
  }, []);
  return [ask, request && <ConfirmDialog {...request} onCancel={() => finish(false)} onConfirm={() => finish(true)} />] as const;
}
