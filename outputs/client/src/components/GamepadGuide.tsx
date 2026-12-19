import { useVoiceDestination } from './VoiceSettings';
import { currentPadFamily } from '../adapters/gamepad';
import { useEffect, useId, useState, type RefObject } from 'react';
import { Gamepad2, X } from 'lucide-react';
import { setOnlineDictation, useOnlineDictation } from '../adapters/dictation';
import { t } from '../i18n/locale';
import './reader-gamepad.css';

export function GamepadGuide({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  const title = useId();
  const [family, setFamily] = useState(currentPadFamily);
  useEffect(() => {
    const element = dialog.current;
    const update = () => setFamily(currentPadFamily());
    element?.addEventListener('toggle', update);
    window.addEventListener('gamepadconnected', update);
    window.addEventListener('gamepaddisconnected', update);
    return () => {
      element?.removeEventListener('toggle', update);
      window.removeEventListener('gamepadconnected', update);
      window.removeEventListener('gamepaddisconnected', update);
    };
  }, [dialog]);
  const [name, ok, back, voiceKey, top, left, right, lt, rt, menu] = {
    xbox: ['Xbox', 'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', '≡'],
    playstation: ['PlayStation', '✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Options'],
    switch: ['Switch', 'B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '+'],
  }[family];
  const voice = !!window.learnSomething?.voiceTyping;
  const { choice, open, speech, stale } = useVoiceDestination();
  const online = useOnlineDictation();
  const row = (key: string, label: string) => <div><dt><kbd dir="ltr" data-face={key.length === 1 || undefined}>{key}</kbd></dt><dd>{t(label)}</dd></div>;
  return <dialog ref={dialog} className="settings-dialog gamepad-guide" data-family={family} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onClose={e => { e.currentTarget.scrollTop = 0; }}>
    <header className="dialog-header">
      <h2 id={title}><Gamepad2 size={21} />{t('手柄操作')} <small dir="ltr">{name}</small></h2>
      <button type="button" className="icon-button" aria-label={t('关闭')} onClick={() => dialog.current?.close()}><X size={18} /></button>
    </header>
    {voice && <div className="dictation-setting">
      <label>
        <input type="checkbox" data-online-dictation disabled={stale && !online} checked={online} aria-describedby={title + '-voice'}
          onChange={event => setOnlineDictation(event.target.checked)} />
        {t(choice ? '在线听写' : 'DeepSeek 在线听写')}
        <kbd data-face>{voiceKey}</kbd>
      </label>
      <p id={title + '-voice'}>{stale ? t('听写连接已变更或不可用，请检查地址并重新保存。') : choice ? <><bdi>{speech?.address}</bdi> · {t('结束时仅将本次录音发送到所选服务，可能产生费用。请在 60 秒内结束，取消或超时不上传。')}</> : t('开启后，请在 60 秒内结束听写。仅将本次录音发送给 DeepSeek，自动识别语言，按时长计费。关闭时使用本机听写。')}</p>
      <button type="button" className="profile-text-button" onClick={() => { dialog.current?.close(); open?.(); }}>{t('语音输入设置')}</button>
    </div>}
    <h3>{t('阅读与选字')}</h3>
    <dl>
      {row(t('左摇杆'), '移动光标，推到底约一秒后加速滚动')}
      {row(ok, '点击，按住可拖动窗口或滚动条')}
      {row(t('右摇杆'), '上下滚动，左右查看宽内容。用左摇杆指向要滚动的区域')}
      {row(ok, '按一次选起点，移到末字再按一次提问')}
      {row(ok, '在高亮上打开批注，重叠时用 ↑ ↓ 选择')}
      {row(voiceKey, '从高亮内开始新选区')}
      {row('← → ↑ ↓', '逐字或逐行微调选区')}
      {row(left + ' / ' + right, '翻页或切换章节。按住预览，松开返回')}
      {row(left + ' / ' + right, '选字时缩小或扩大范围，批注中切换问答')}
      {row(lt, '翻译选区或指向的词。按住查看，松开收起')}
      {row(rt, '截图批注，用确认键依次选两个对角')}
      {row('R3', '自动滚动或停止，用右摇杆调速')}
      {row(menu, '在正文打开手柄操作说明')}
    </dl>
    <h3>{t('批注与追问')}</h3>
    <dl>
      {voice && row(voiceKey, '开始或停止听写，返回键取消')}
      {row(ok, '核对文字后发送提问或追问')}
      {row('← / →', '切换同一位置的批注')}
      {row('L3', '标记重点。按住临时查看原文，松开恢复')}
      {row('R3', '跳至最新回答，长按返回刚才的位置')}
      {row(top, '打开删除确认')}
      {row(back, '取消选择或返回')}
    </dl>
    <h3>{t('组合键')}</h3>
    <dl>
      {row(top + ' + ' + left, '文档与聊天并排显示')}
      {row(top + ' + ' + right, '工作台首页')}
      {row(top + ' + ↑ / ↓', '个人 Wiki / 批注总览')}
      {row(top + ' + ← / →', '目录 / 暂存资料')}
      {row(top + ' + ' + lt + ' / ' + rt, '缩小 / 放大')}
    </dl>
  </dialog>;
}
