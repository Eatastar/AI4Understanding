import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AudioLines, X } from 'lucide-react';
import { setOnlineDictation, useOnlineDictation, useVoiceChoice } from '../adapters/dictation';
import type { ModelSettings, ProfileInput } from '../domain/types';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { t } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import { NativeSelect } from './NativeSelect';
import { SettingsDialog } from './SettingsDialog';

type Connections = {
  settings: ModelSettings;
  onSaveProfile: (input: ProfileInput) => Promise<ModelSettings>;
  onDeleteProfile: (id: string) => Promise<void>;
};
const VoiceContext = createContext<{ open: () => void; settings: ModelSettings } | null>(null);

export function VoiceSettingsProvider({ children, ...props }: Connections & { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <VoiceContext.Provider value={{ open: () => setOpen(true), settings: props.settings }}>
    {children}
    {open && <VoiceSettings {...props} onClose={() => setOpen(false)} />}
  </VoiceContext.Provider>;
}

export function useVoiceDestination() {
  const context = useContext(VoiceContext);
  const choice = useVoiceChoice();
  const selected = context?.settings.profiles.find(p => p.id === choice?.profileId);
  const speech = selected?.speech;
  return { open: context?.open, choice, speech,
    stale: !!choice && (!speech || speech.fingerprint !== choice.fingerprint) };
}

export function VoiceSettingsButton() {
  useLocale();
  const context = useContext(VoiceContext);
  if (!context || !window.learnSomething?.voiceTyping) return null;
  return <button type="button" className="document-icon-button voice-settings-trigger" title={t('语音输入设置')}
    aria-label={t('语音输入设置')} onClick={context.open}><AudioLines size={18} /></button>;
}

function VoiceSettings({ settings, onSaveProfile, onDeleteProfile, onClose }: Connections & { onClose: () => void }) {
  useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const online = useOnlineDictation(), saved = useVoiceChoice();
  const [enabled, setEnabled] = useState(online);
  const [id, setId] = useState(saved?.profileId ?? '');
  const [model, setModel] = useState(saved?.model ?? '');
  const [manage, setManage] = useState<{ profileId: string | null | undefined } | null>(null);
  const [style] = useState(() => {
    const reader = document.querySelector('.document-reader');
    if (!reader) return {};
    const computed = getComputedStyle(reader);
    return Object.fromEntries(['paper', 'panel', 'surface', 'code', 'hover', 'border', 'border-strong', 'text', 'ink', 'muted', 'accent', 'focus', 'danger'].map(key => ['--ls-' + key, computed.getPropertyValue('--ls-' + key)])) as CSSProperties;
  });
  useEffect(() => { dialog.current?.showModal(); }, []);
  const selected = settings.profiles.find(p => p.id === id);
  const service = selected?.speech;
  const valid = !!service && (service.deepseek || !!model.trim());
  const changed = !!id && (!service || (saved?.profileId === id && service.fingerprint !== saved.fingerprint));
  const choose = (next: string) => {
    if (next !== id) setModel(next === saved?.profileId ? saved.model : '');
    setId(next);
  };
  return <><dialog ref={dialog} className="settings-dialog translation-settings voice-settings" style={style}
    aria-labelledby="voice-settings-title" onCancel={onClose}>
    <header className="dialog-header"><div><span className="eyebrow">DICTATION</span>
      <h2 id="voice-settings-title">{t('语音输入设置')}</h2>
      <p className="profile-dialog-intro">{t('聊天和批注共用听写设置。识别结果填入输入框，由你发送。')}</p>
    </div><button type="button" className="icon-button" aria-label={t('关闭')} onClick={onClose}><X size={20} /></button></header>
    <form onSubmit={event => {
      event.preventDefault();
      if (enabled && (!service || !valid)) return;
      setOnlineDictation(enabled, enabled && service ? {
        profileId: id, fingerprint: service.fingerprint, model: service.deepseek ? '' : model.trim(),
      } : saved);
      onClose();
    }}>
      <label className="field-label">{t('语音输入')}<NativeSelect value={enabled ? 'online' : 'local'}
        onChange={event => setEnabled(event.target.value === 'online')}>
        <option value="local">{t('本机语音输入')}</option>
        <option value="online">{t('在线听写')}</option>
      </NativeSelect></label>
      {enabled && <>
        <label className="field-label">{t('听写 API 连接')}<NativeSelect value={selected?.id ?? ''}
          onChange={event => choose(event.target.value)}>
          <option value="">{t('请选择听写连接')}</option>
          {settings.profiles.map(p => <option key={p.id} value={p.id} disabled={!p.speech}>
            {p.name} · {p.speech?.deepseek ? 'DeepSeek ASR' : p.speech ? p.baseURL : t('不可用')}
          </option>)}
        </NativeSelect></label>
        <div className="translation-connection-actions">
          <button type="button" className="document-tool-button" onClick={() => setManage({ profileId: null })}>{t('新建共享 API 连接')}</button>
          <button type="button" className="document-tool-button" disabled={!settings.profiles.length} onClick={() => setManage({ profileId: selected?.id })}>{t('管理共享连接')}</button>
        </div>
        {changed && <p className="form-error" role="alert">{t('听写连接已变更或不可用，请检查地址并重新保存。')}</p>}
        {!service?.deepseek && <p className="field-help">{t('可用 DeepSeek 官方连接或支持 /audio/transcriptions 的兼容服务。听写选择独立于聊天和翻译。')}</p>}
        {service && !service.deepseek && <label className="field-label">{t('语音识别模型')}
          <input className="field-input" value={model} maxLength={200} required placeholder="whisper-1"
            onChange={event => setModel(event.target.value)} /></label>}
        {service && <p className="field-help" dir="ltr" style={{ overflowWrap: 'anywhere' }}>{service.address}</p>}
        <p className="field-help">{t('结束时仅将本次录音发送到所选服务，可能产生费用。请在 60 秒内结束，取消或超时不上传。')}</p>
      </>}
      <footer className="dialog-footer"><button type="button" className="profile-text-button" onClick={onClose}>{t('取消')}</button>
        <button className="primary-button" type="submit" disabled={enabled && !valid} {...confirmShortcut}>{t('保存')}</button></footer>
    </form>
  </dialog>
  {manage && <SettingsDialog settings={settings} style={style} purpose="dictation" initialProfileId={manage.profileId}
    onClose={() => setManage(null)} onDeleteProfile={onDeleteProfile} onSelectProfile={async next => { if (next) choose(next); }}
    onSaveProfile={async input => {
      const before = new Set(settings.profiles.map(p => p.id));
      const next = await onSaveProfile({ ...input, activate: false });
      const added = input.id || next.profiles.find(p => !before.has(p.id))?.id;
      if (added) choose(added);
    }} />}
  </>;
}
