import { t, getLocale } from '../i18n/locale';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { ConfirmDialog } from './ConfirmDialog';
import { localizedResponsePrompt } from '../domain/response-language';
import { useLocale } from '../i18n/react';
import { LanguageSelector } from './LanguageSelector';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Check, KeyRound, Pencil, PlugZap, Plus, Trash2, X } from 'lucide-react';
import type { ModelProfile, ModelSettings, ProfileInput } from '../domain/types';
import { apiFormatOptions, connectionPresets, otherConnectionPresets, profileFromPreset } from '../domain/model-presets';
import { NativeSelect as SettingsSelect } from './NativeSelect';
import { ModelCombobox } from './ModelCombobox';

function editProfile(profile: ModelProfile): ProfileInput {
  return {
    id: profile.id, name: profile.name, apiFormat: profile.apiFormat,
    baseURL: profile.baseURL, model: profile.model, systemPrompt: localizedResponsePrompt(profile.systemPrompt, getLocale()),
    ...(profile.imageInput ? { imageInput: profile.imageInput } : {}),
  };
}

export function SettingsDialog({ settings, purpose = 'chat', initialProfileId, style, onClose, onSaveProfile, onDeleteProfile, onSelectProfile }: {
  settings: ModelSettings;
  purpose?: 'chat' | 'translation' | 'dictation';
  initialProfileId?: string | null;
  style?: CSSProperties;
  onClose: () => void;
  onSaveProfile: (value: ProfileInput) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onSelectProfile: (id: string | null) => Promise<void>;
}) {
  useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const connectionName = useRef<HTMLInputElement>(null);
  const firstProfile = initialProfileId === null ? undefined : settings.profiles.find(profile => profile.id === (initialProfileId ?? settings.activeProfileId)) ?? settings.profiles[0];
  const [form, setForm] = useState<ProfileInput>(() => firstProfile ? editProfile(firstProfile) : { ...profileFromPreset(connectionPresets[0], purpose !== 'chat' ? '' : settings.systemPrompt), name: t(connectionPresets[0].name) });
  const [presetId, setPresetId] = useState<string | null>(firstProfile ? null : 'relay');
  const [otherPresetId, setOtherPresetId] = useState('custom');
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | 'select' | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const currentProfile = settings.profiles.find(profile => profile.id === form.id);
  const retainedKey = Boolean(currentProfile?.hasApiKey && !clearApiKey);
  const otherPreset = otherConnectionPresets.find(item => item.id === otherPresetId);
  const preset = presetId === 'other' ? otherPreset : connectionPresets.find(item => item.id === presetId);
  const format = apiFormatOptions.find(item => item.value === form.apiFormat);

  useEffect(() => { dialog.current?.showModal(); }, []);

  function choosePreset(id: string) {
    const next = connectionPresets.find(item => item.id === id);
    if (!next) return;
    setForm({ ...profileFromPreset(next, purpose !== 'chat' ? '' : settings.systemPrompt), name: t(next.name) });
    setOtherPresetId('custom');
    setPresetId(id); setApiKey(''); setClearApiKey(false); setDeleteId(null); setError('');
  }
  function chooseOtherPreset(id: string) {
    const next = otherConnectionPresets.find(item => item.id === id);
    if (!next) return;
    setForm({ ...profileFromPreset(next, purpose !== 'chat' ? '' : settings.systemPrompt), name: t(next.name) });
    setOtherPresetId(id); setApiKey(''); setClearApiKey(false); setDeleteId(null); setError('');
  }
  function chooseProfile(profile: ModelProfile) {
    setForm(editProfile(profile)); setPresetId(null); setApiKey('');
    setClearApiKey(false); setDeleteId(null); setError('');
  }
  function changeConnection(value: Partial<ProfileInput>) {
    setForm(previous => ({ ...previous, ...value }));
    setApiKey('');
    if (currentProfile?.hasApiKey) setClearApiKey(true);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError(''); setBusy('save');
    try {
      await onSaveProfile({ ...form, apiKey: apiKey.trim() || undefined, clearApiKey: clearApiKey && !apiKey.trim(), activate: purpose === 'chat' });
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : '配置未能保存，请重试。'); }
    finally { setBusy(null); }
  }
  async function selectProfile(id: string | null) {
    setError(''); setBusy('select');
    try { await onSelectProfile(id); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : '暂时无法切换模型，请重试。'); }
    finally { setBusy(null); }
  }
  async function deleteProfile(id: string) {
    setError(''); setBusy('delete');
    try {
      await onDeleteProfile(id);
      if (form.id === id) choosePreset('other');
      setDeleteId(null);
    } catch (e) { setError(e instanceof Error ? e.message : '配置未能删除，请重试。'); }
    finally { setBusy(null); }
  }

  return <dialog className="settings-dialog profile-settings-dialog" style={style} ref={dialog} onCancel={onClose} aria-labelledby="settings-title">
    <header className="dialog-header">
      <div><h2 id="settings-title">{purpose === 'dictation' ? t("听写的共享 API 连接") : purpose === 'translation' ? t("翻译的共享 API 连接") : t("我的模型")}</h2><p className="profile-dialog-intro">{purpose === 'dictation' ? t("编辑共享连接会影响所有使用它的功能。") : purpose === 'translation' ? t("新建连接可供全程序使用；编辑共享连接会影响所有使用它的功能。翻译提示词在翻译设置中调整。") : t("提前保存连接，聊天时在输入框左下角切换。")}</p></div>
      <button type="button" className="icon-button" aria-label={t("关闭设置")} onClick={onClose}><X size={20} /></button>
    </header>

    <div className="app-preferences"><span>{t("界面语言")}</span><LanguageSelector /></div><p className="field-help language-scope">{t('AI 默认回答和翻译目标跟随界面语言；自定义语言优先，已有内容不会被改写。')}</p>
    <section className="saved-profiles" aria-labelledby="saved-profiles-title">
      <div className="profile-section-heading"><h3 id="saved-profiles-title">{t("已保存的连接")}</h3><button type="button" className="profile-text-button" disabled={Boolean(busy)} onClick={() => choosePreset('other')}><Plus size={14} />{t("新建")}</button></div>
      {settings.profiles.length === 0 && <p className="profile-empty">{t("还没有保存的模型，选一个下方模板开始。")}</p>}
      {settings.profiles.length > 0 && <>
        <div className="profile-picker-row">
          <SettingsSelect wrapperClassName="profile-picker" aria-label={t("已保存的连接")} value={currentProfile?.id ?? ''} disabled={Boolean(busy)} onChange={event => {
            const next = settings.profiles.find(profile => profile.id === event.target.value);
            if (next) chooseProfile(next);
          }}>
            <option value="" disabled>{t("选择已保存的连接（{0}）", [settings.profiles.length])}</option>
            {settings.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name} · {profile.model}{settings.activeProfileId === profile.id && settings.mode === 'api' ? t(" ✓ 使用中") : ''}</option>)}
          </SettingsSelect>
          <div className="profile-picker-actions">
            <button type="button" className="profile-text-button" onClick={() => currentProfile && selectProfile(currentProfile.id)} disabled={Boolean(busy) || !currentProfile || (purpose === 'chat' && settings.activeProfileId === currentProfile.id && settings.mode === 'api')}>{purpose === 'dictation' ? t("用于听写") : purpose === 'translation' ? t("用于翻译") : currentProfile && settings.activeProfileId === currentProfile.id && settings.mode === 'api' ? t("使用中") : t("使用")}</button>
            <button type="button" className="icon-button" aria-label={t("编辑所选连接")} title={t("编辑所选连接")} onClick={() => { connectionName.current?.focus(); connectionName.current?.select(); }} disabled={Boolean(busy) || !currentProfile}><Pencil size={14} /></button>
            <button type="button" className="icon-button" aria-label={t("删除所选连接")} title={t("删除所选连接")} onClick={() => { setError(''); if (currentProfile) setDeleteId(currentProfile.id); }} disabled={Boolean(busy) || !currentProfile}><Trash2 size={14} /></button>
          </div>
        </div>
        {currentProfile && <p className="profile-selection-status">{currentProfile.hasApiKey ? (currentProfile.keySaved ? t("密钥已加密保存") : t("密钥仅本次有效")) : t("未设置密钥；本机服务未启用鉴权时可留空")}<span>{purpose === 'dictation' ? t("选择此连接用于听写，不切换聊天连接。") : purpose === 'translation' ? t("选择此连接用于翻译，不切换聊天连接。") : t("选择后可在下方编辑，点击“使用”切换。")}</span></p>}
        {deleteId && currentProfile?.id === deleteId && <ConfirmDialog className="profile-delete-confirm"
          title={t('删除模型连接？')} action={t(busy === 'delete' ? '删除中…' : '确认删除')}
          busy={Boolean(busy)} error={error && t(error)} onCancel={() => { setDeleteId(null); setError(''); }}
          onConfirm={() => void deleteProfile(deleteId)}>
          <strong dir="auto">{currentProfile.name}</strong>
          <p>{t('此连接及其密钥将被删除，聊天和批注会保留。')}</p>
        </ConfirmDialog>}
      </>}
      {purpose === 'chat' && <button type="button" className="profile-demo-button" onClick={() => selectProfile(null)} disabled={Boolean(busy)}>{settings.mode === 'demo' && <Check size={13} />}{t("使用本地演示")}<span>{t("不调用 API")}</span></button>}
    </section>

    <form onSubmit={submit}>
      <fieldset className="profile-form-fields" disabled={Boolean(busy)}>
        <legend className="profile-form-title">{form.id ? t("编辑连接") : t("新建连接")}</legend>
        <div className="connection-templates" role="group" aria-label={t("选择连接模板")}>
          {connectionPresets.map(item => <button type="button" key={item.id} className={`connection-template${presetId === item.id ? ' selected' : ''}`} aria-pressed={presetId === item.id} onClick={() => choosePreset(item.id)} title={t(item.description)}>{t(item.name)}</button>)}
        </div>
        {presetId === 'other' && <div className="other-connection-presets">
          <label className="field-label">{t("常用服务")}<SettingsSelect value={otherPresetId} onChange={event => chooseOtherPreset(event.target.value)}>{otherConnectionPresets.map(item => <option value={item.id} key={item.id}>{t(item.name)}</option>)}</SettingsSelect></label>
          <p className="field-help">{t(otherPreset?.description || "")}</p>
        </div>}
        <p className="field-help profile-template-help">{form.id ? t("编辑当前配置；点击模板会新建另一项连接，需重新填写密钥。") : t("模板只预填接口格式；地址、模型名称和回答偏好都可以修改。")}</p>
        <label className="field-label">{t("连接名称")}<input ref={connectionName} className="field-input" value={form.name} maxLength={80} required onChange={e => setForm({ ...form, name: e.target.value })} placeholder={t("例如：本地模型、Kimi、我的 GPT")} autoComplete="off" /></label>
        <p className="field-help">{t("连接名称只作本地备注，不影响调用模型。")}</p>
        <label className="field-label">{t("接口格式")}<SettingsSelect aria-describedby="api-format-help" value={form.apiFormat} onChange={e => changeConnection({ apiFormat: e.target.value as ProfileInput['apiFormat'] })}>{apiFormatOptions.map(item => <option key={item.value} value={item.value}>{t(item.label)}</option>)}</SettingsSelect></label>
        <p className="field-help" id="api-format-help">{t("这里选择数据格式，和模型品牌分开；常用服务会自动填好。")}{t(format?.help || "")}</p>
        <label className="field-label">{t("API 地址")}<input className="field-input" type="url" value={form.baseURL} required onChange={e => changeConnection({ baseURL: e.target.value })} placeholder={t(preset?.addressPlaceholder ?? t("填写服务商提供的 API 基础地址，例如 https://api.example.com/v1"))} autoComplete="off" /></label>
        <p className="field-help">{t("推荐填写 API 基础地址；也兼容以 /responses、/chat/completions 或 /messages 结尾的完整地址。本机服务可使用 HTTP。")}</p>
        <label className="field-label">{t("API 密钥")}<span className="field-side">{apiKey.trim() ? t("将使用新密钥") : retainedKey ? (currentProfile?.keySaved ? t("已加密保存") : t("本次运行已设置")) : t("未填写，可稍后补充")}</span>
          <span className="password-field"><KeyRound size={16} /><input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} autoComplete="off" placeholder={retainedKey ? t("留空保留此连接的密钥") : t("输入此服务的 API Key，也可先留空")} /></span>
        </label>
        {clearApiKey && currentProfile?.hasApiKey && <p className="profile-key-notice">{t("接口地址或格式已修改，原密钥不会沿用。请填写新密钥，或留空稍后补充。")}</p>}
        <ModelCombobox value={form.model} connection={form} template={preset?.id} apiKey={apiKey} retainedKey={retainedKey} clearApiKey={clearApiKey}
          disabled={Boolean(busy)} onChange={model => setForm(previous => ({ ...previous, model }))} />
        <p className="field-help profile-storage-help">{settings.persistence === 'encrypted' ? t("密钥使用本机系统加密保存，重启后可继续使用。") : settings.persistence === 'configuration' ? t("连接配置会保存在本机；密钥仅本次运行有效，重启后需重新填写。") : t("当前只能在本次运行中保留连接和密钥，退出后需重新填写。")}{t("密钥不会进入聊天记录或聊天备份。")}</p>
        {settings.storageWarning && <p className="profile-key-notice">{t(settings.storageWarning)}</p>}
        <label className="field-label">{t('图片理解')}<SettingsSelect value={form.imageInput || 'auto'} onChange={event => setForm({ ...form, imageInput: event.target.value as ProfileInput['imageInput'] })}><option value="auto">{t('自动：按接口返回判断')}</option><option value="supported">{t('支持图片')}</option><option value="unsupported">{t('不支持图片（仅文字）')}</option></SettingsSelect></label><p className="field-help">{t('不确定时保留自动；明确只支持文字时可提前阻止图片请求。')}</p>
        {purpose === 'chat' && <><label className="field-label">{t("回答偏好")}<textarea className="field-input" rows={3} value={localizedResponsePrompt(form.systemPrompt, getLocale())} onChange={e => setForm({ ...form, systemPrompt: e.target.value })} placeholder={t("例如：解释清楚，适当举例。")} /></label><p className="field-help">{t('默认按界面语言回答；在偏好或本次问题中指定其他语言时，按你的要求回答。')}</p></>}
      </fieldset>
      {!deleteId && error && <p className="form-error" role="alert">{t(error)}</p>}
      <footer className="dialog-footer profile-dialog-footer"><span>{t("保存和切换都不会发送问题")}</span><div><button type="button" className="profile-text-button" onClick={onClose} disabled={Boolean(busy)}>{t("取消")}</button><button className="primary-button" {...confirmShortcut} disabled={Boolean(busy)} type="submit"><PlugZap size={16} />{busy === 'save' ? t("保存中…") : purpose === 'dictation' ? t("保存并用于听写") : purpose === 'translation' ? t("保存并用于翻译") : t("保存并使用")}</button></div></footer>
    </form>
    <details className="project-about"><summary>{t("关于本项目")}</summary><strong>{__APP_NAME__} ({__APP_SHORT_NAME__})</strong><p>{t("本项目的原创应用代码全部由 GPT 通过 Codex 实现；发起者负责提出想法、确定需求及功能取舍。第三方组件保留各自作者署名与许可证。")}</p><p>{t("欢迎下载、使用 AI agent 或 vibe coding 修改成适合自己的版本。发布衍生版本时，请在说明中链接本项目。")}</p><a href="https://github.com/Eatastar/AI-Embedded-Paper-PDF-Reader" target="_blank" rel="noreferrer">{t("项目源码与说明")}</a></details>
  </dialog>;
}
