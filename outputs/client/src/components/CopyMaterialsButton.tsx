import { useEffect, useState } from 'react';
import { Check, Copy, TriangleAlert } from 'lucide-react';
import { t } from '../i18n/locale';

/** Text only, from the current selection. No clipboard reads, uploads or model calls. */
export function CopyMaterialsButton({ markdown, disabled, className }: {
  markdown: () => string; disabled?: boolean; className: string;
}) {
  const [state, setState] = useState<'ready' | 'copying' | 'copied' | 'error'>('ready');
  const copy = async () => {
    setState('copying');
    try {
      const text = markdown();
      if (!text.trim()) throw new Error('Empty selection');
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('error');
    }
  };
  useEffect(() => {
    if (state !== 'copied' && state !== 'error') return;
    const reset = window.setTimeout(() => setState('ready'), 2400);
    return () => window.clearTimeout(reset);
  }, [state]);
  const Icon = state === 'copied' ? Check : state === 'error' ? TriangleAlert : Copy;
  return <button type="button" className={className + ' copy-materials'} onClick={() => void copy()}
    disabled={disabled || state === 'copying'} title={t('复制所选文字，可粘贴给外部 AI。不含图片和 PDF。')}>
    <Icon aria-hidden="true" size={14} /><span aria-live="polite">{t(state === 'copied' ? '已复制' :
      state === 'error' ? '复制失败，请重试' : '复制给 AI')}</span>
  </button>;
}
