import { PasteShortcuts } from './PasteReading';
import { useEffect, useRef, useState } from 'react';
import { desktop } from '../adapters/desktop';
import { includeLinkedOriginals, setIncludeLinkedOriginals } from '../adapters/backup-reading';
import { confirmShortcut } from '../hooks/confirmation-shortcut';
import { ChevronRight, Globe, Palette, Settings, X } from 'lucide-react';
import { t } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import { LanguageSelector } from './LanguageSelector';
import { useTranslation } from './Translation';
import { DEFAULT_FIGURE_SHORTCUT, shortcutLabel } from '../domain/translation';

function OriginalBackupSwitch() {
  const [enabled, setEnabled] = useState(includeLinkedOriginals);
  const [failed, setFailed] = useState(false);
  function change(next: boolean) {
    try { setIncludeLinkedOriginals(next); setEnabled(next); setFailed(false); }
    catch { setFailed(true); }
  }
  return <section className="original-backup-setting">
    <label><span>{t('自动备份本地原件')}</span>
      <input type="checkbox" role="switch" aria-describedby="original-backup-help" checked={enabled} onChange={event => change(event.target.checked)} />
    </label>
    <p id="original-backup-help" className="field-help">{enabled
      ? t('在本机备份关联的原文件，相同内容只保存一份。')
      : t('仍备份批注、Wiki 和阅读进度，已有备份不变。请自行保管原文件。')}</p>
    {failed && <p role="alert">{t('无法保存设置，请重试。')}</p>}
  </section>;
}

export function AppSettingsDialog({ onClose, onModels, onAppearance, onWebSearch }: { onClose: () => void; onModels: () => void; onAppearance: () => void; onWebSearch: () => void }) {
  useLocale();
  const figureShortcut = useTranslation()?.preferences.figureShortcut ?? DEFAULT_FIGURE_SHORTCUT;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="settings-dialog app-settings-dialog" aria-labelledby="app-settings-title" onCancel={onClose}>
    <header className="dialog-header"><div><h2 id="app-settings-title">{t('设置')}</h2><p className="profile-dialog-intro">{t('调整界面语言，管理模型连接。')}</p></div><button type="button" className="icon-button" aria-label={t('关闭设置')} onClick={onClose}><X size={20} /></button></header>
    <div className="app-preferences"><span>{t('界面语言')}</span><LanguageSelector /></div>
    <p className="field-help language-scope">{t('AI 默认回答和翻译目标跟随界面语言；自定义语言优先，已有内容不会被改写。')}</p>
    <button type="button" className="app-settings-action" aria-haspopup="dialog" onClick={() => { dialog.current?.close(); onAppearance(); }}><Palette size={17} /><span>{t('配色')}</span><ChevronRight size={17} /></button>
    {desktop()?.backups.reference && <OriginalBackupSwitch />}
    <section className="app-shortcuts" aria-label={t('快捷键')}><h3>{t('快捷键')}</h3><PasteShortcuts /><div><span>{t('截图批注')}</span><kbd>{shortcutLabel(figureShortcut)}</kbd></div><p className="field-help">{t('在 PDF 原排版中开启框选，再按一次或按 Esc 取消。')}</p></section>
    <button type="button" className="app-settings-action" onClick={onModels}><Settings size={17} /><span>{t('模型与 API 连接')}</span><ChevronRight size={17} /></button>
    <button type="button" className="app-settings-action" onClick={onWebSearch}><Globe size={17} /><span>{t('网页检索')}</span><ChevronRight size={17} /></button>
    <footer className="dialog-footer"><span>{__APP_NAME__} · {__APP_VERSION__}</span><button type="button" className="primary-button" {...confirmShortcut} onClick={onClose}>{t('完成')}</button></footer>
  </dialog>;
}
