import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { useVoiceDestination } from './VoiceSettings';
import type { DictationError } from '../adapters/desktop';
import { useOnlineDictation } from '../adapters/dictation';
import { t } from '../i18n/locale';

type State = 'idle' | 'starting' | 'listening' | 'stopping' | 'empty' | 'limit' | 'changed' | DictationError;
const messages: Record<Exclude<State, 'idle'>, string> = {
  starting: '正在启动听写…',
  listening: '听写中…',
  stopping: '正在识别…',
  empty: '没有听清，请重试。',
  silent: '没有收到声音，请检查默认麦克风和静音状态。',
  unavailable: '听写不可用，请检查麦克风权限和 Windows 语音包。',
  limit: '听写内容超出输入上限，请分段重试。',
  changed: '听写连接已变更或不可用，请检查地址并重新保存。',
  onlineConfig: '请检查语音输入设置中的连接、密钥和识别模型。',
  onlineBalance: '听写服务余额不足。',
  onlineBusy: '听写服务繁忙，请稍后重试。',
  onlineFailed: '在线听写失败，请检查网络、连接和识别模型。',
  onlineTimeout: '已达 60 秒，录音未上传。请分段听写。',
};

export function VoiceInputButton({ disabled, onActive }: { disabled?: boolean; onActive: (active: boolean) => void }) {
  const [state, setState] = useState<State>('idle');
  const { choice, stale, speech } = useVoiceDestination();
  const online = useOnlineDictation();
  const session = useRef<{ stop: () => void; cancel: () => void } | null>(null);
  const voiceTyping = window.learnSomething?.voiceTyping;
  const active = state === 'starting' || state === 'listening' || state === 'stopping';
  useEffect(() => () => session.current?.cancel(), [disabled]);
  useEffect(() => {
    if (active || state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 5500);
    return () => clearTimeout(timer);
  }, [active, state]);
  if (!voiceTyping) return null;
  const title = t(active ? '结束听写' : online ? '在线听写' : '本机语音输入');
  const status = state === 'idle' ? '' : online && state === 'unavailable'
    ? t('听写不可用，请检查麦克风权限。') : t(messages[state]);

  function toggle(button: HTMLButtonElement) {
    if (session.current) { session.current.stop(); return; }
    const input = button.closest('.annotation-draft, .sub-annotation-composer, .main-composer, .inquiry-search-form')
      ?.querySelector<HTMLTextAreaElement | HTMLInputElement>(':is(textarea,input)[data-voice-input]:enabled:not([readonly])');
    if (!voiceTyping || !input) return;
    if (online && stale) { setState('changed'); return; }
    input.focus({ preventScroll: true });
    const original = input.value, start = input.selectionStart, end = input.selectionEnd;
    if (start === null || end === null) return;
    const listeners = new AbortController();
    const finish = (next: State) => {
      listeners.abort();
      session.current = null;
      setState(next);
      onActive(false);
    };
    setState('starting');
    onActive(true);
    try {
      const control = voiceTyping(result => {
        if (listeners.signal.aborted) return;
        if (result.state === 'listening') {
          setState(old => old === 'starting' ? 'listening' : old);
          return;
        }
        if (result.state === 'processing') { setState('stopping'); return; }
        const words = result.text?.trim();
        finish(result.state === 'done' ? (words ? 'idle' : 'empty') :
          result.state === 'cancelled' ? 'idle' : result.state);
        // Never write a late transcript into a different draft or overwrite typing.
        if (result.state !== 'done' || !words || !input.isConnected || document.activeElement !== input ||
            input.value !== original || input.disabled || input.readOnly) return;
        if (input.maxLength >= 0 && original.length - (end - start) + words.length > input.maxLength) {
          setState('limit'); return;
        }
        input.setRangeText(words, start, end, 'end');
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: words }));
      }, online, online ? choice : undefined);
      const cancel = () => { finish('idle'); control('cancel'); };
      session.current = { cancel, stop: () => { setState('stopping'); control('stop'); } };
      const options = { signal: listeners.signal };
      input.addEventListener('blur', cancel, options);
      input.addEventListener('input', cancel, options);
      window.addEventListener('blur', cancel, options);
      window.addEventListener('gamepaddisconnected', cancel, options);
    } catch { finish('unavailable'); }
  }

  return <>
    <button type="button" className="annotation-icon-button" data-voice-button data-online={online || undefined} aria-pressed={active}
      disabled={disabled || state === 'stopping'} title={title} aria-label={title}
      onPointerDown={event => event.preventDefault()} onClick={event => toggle(event.currentTarget)}>
      {active ? <Square size={12} fill="currentColor" /> : <Mic size={15} />}
    </button>
    {status && <span role="status" className="voice-input-status">{active && online && (!choice || speech?.deepseek) && 'DeepSeek · '}{status}</span>}
  </>;
}
