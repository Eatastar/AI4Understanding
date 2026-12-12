// Exercise the built reader with a fresh in-memory browser partition and no provider.
import { app, BrowserWindow, ipcMain } from 'electron';
import { once } from 'node:events';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppServer } from '../server/app.mjs';
import { installDesktopBridge } from '../desktop/desktop-bridge.cjs';
import { createWikiStore } from '../desktop/wiki-store.cjs';
import { createKnowledgeStore } from '../desktop/knowledge-store.cjs';
import { createBackupStore } from '../desktop/backup-store.cjs';

async function exercise() {
  const check = (ok, detail) => { if (!ok) throw Error(detail); };
  const find = selector => document.querySelector(selector);
  const wait = async (read, message) => {
    const deadline = performance.now() + 10000;
    while (performance.now() < deadline) {
      const result = read();
      if (result) return result;
      await new Promise(requestAnimationFrame);
    }
    throw Error(message);
  };
  const el = selector => wait(() => find(selector), selector);
  const click = async selector => (await el(selector)).click();
  const action = async (scope, name) => (await wait(() =>
    [...scope.querySelectorAll('button')].find(b => !b.disabled && b.getClientRects().length &&
      (b.textContent.trim() === name || b.getAttribute('aria-label') === name)), name)).click();
  const popup = card => card.closest('.annotation-popup');
  const box = card => popup(card).getBoundingClientRect();
  const key = (card, selector, key) => popup(card).querySelector(selector)
    .dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, shiftKey: true}));
  const type = (input, text) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  };
  const select = node => {
    const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(text, 0); range.setEnd(text, 16);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    const rect = range.getBoundingClientRect();
    node.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, pointerType: 'mouse', clientX: rect.right - 1, clientY: rect.top + 2}));
    return rect;
  };

  // A one-page ASCII PDF with a line near the right and bottom edges.
  const line = 'BT /F 14 Tf 350 44 Td (Measure this displacement.) Tj ET';
  let pdf = '%PDF-1.4\n', offsets = '';
  for (const [i, object] of [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 320] /Resources << /Font << /F 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + line.length + ' >>\nstream\n' + line + '\nendstream',
  ].entries()) {
    offsets += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + pdf.length + '\n%%EOF\n';

  await el('.app-shell');
  if (find('dialog:has(.inquiry-setup-body)')) {
    await click('.inquiry-setup-body input');
    await click('dialog:has(.inquiry-setup-body) .secondary-button');
  }
  localStorage.setItem('ai4u.annotation.window-size', '{"width":700,"height":900}');
  const input = await el('input[aria-label="选择 PDF 或电子书"]');
  const transfer = new DataTransfer();
  transfer.items.add(new File([pdf], 'window-check.pdf', {type: 'application/pdf'}));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
  const source = select(await el('.document-text-layer span[role=presentation]'));
  await click('[data-testid="create-annotation"]');
  const root = '.annotation-card[data-annotation-id]', child = '[data-sub-annotation]';
  const draft = await el(root);
  check(box(draft).width === 390 && box(draft).height <= 360, 'A new draft inherited a previous size');
  await wait(() => {
    const r = box(draft);
    return r.right <= source.left || r.left >= source.right || r.top >= source.bottom || r.bottom <= source.top;
  }, 'A draft covered the selected text despite space beside it');
  await action(draft, '只写批注');
  type(draft.querySelector('textarea'), 'Compare the first measurement.\n\n' + 'Check the distance between the supports. '.repeat(80));
  await action(draft, '保存批注');
  await el('.annotation-note-response');
  await action(draft, '关闭批注');
  if (!find('.reader-navigation:not([hidden])')) await action(document, '文档导航');
  await click('[data-reader-tab=notes]');
  await click('.reader-note-results li > button');
  const parent = await el(root);
  await wait(() => box(parent).height > 360 && box(parent).width === 500, 'Expected reading dimensions on reopen');
  await Promise.all(popup(parent).getAnimations().map(a => a.finished));
  select(await el('.parent-annotation-answer [data-parent-answer-block] p, .parent-annotation-answer p[data-parent-answer-block]'));
  await action(parent, '追问这句话');
  const sub = await el(child);
  check(box(sub).width === 390 && box(sub).height <= 360, 'Child inherited reading dimensions');
  await action(sub, '只写批注');
  type(sub.querySelector('textarea'), 'A separate note. '.repeat(100));
  await action(sub, '保存批注');
  await el(child + ' .sub-annotation-turn');
  await wait(() => box(sub).height >= 350, 'Saved child did not lay out');
  key(sub, '.resize-s', 'ArrowDown');
  await wait(() => box(sub).height > 360, 'Child did not resize');
  const start = box(parent), before = box(sub);
  key(parent, '.annotation-card-header', start.left > 80 && before.left > 80 ? 'ArrowLeft' : 'ArrowRight');
  await wait(() => Math.abs(box(parent).left - start.left) === 30 &&
    box(parent).left - start.left === box(sub).left - before.left, 'Resizing detached the child from its parent');
  for (let i = 0; i < 12; i++) {
    key(sub, '.resize-s', 'ArrowUp');
    await new Promise(requestAnimationFrame);
  }
  await wait(() => sub.scrollHeight <= sub.clientHeight + 1 &&
    sub.querySelector('.sub-annotation-scroll').clientHeight >= 80, 'Child controls squeezed out the text');
  for (const card of [parent, sub]) {
    const r = box(card);
    check(!popup(card).style.cssText.includes('NaN') && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, 'Invalid popup geometry');
  }
  await action(sub, '关闭子批注');
  await action(parent.querySelector('.annotation-chat-action'), '整理到 Wiki');
  const enableAI = await el('.wiki-picker-ai input');
  if (!enableAI.checked) enableAI.click();
  await action(document, '进入 Wiki 编辑器');
  const panel = await el('.wiki-reference-panel');
  if (panel.dataset.mode !== 'solid') await click('.wiki-reference-mode');
  type(await el('.wiki-ai-edit textarea'), 'Organize this note');
  const generate = await el('.wiki-ai-composer-actions .wiki-action-primary');
  generate.scrollIntoView({ block: 'nearest' });
  await wait(() => {
    const r = generate.getBoundingClientRect();
    return panel.offsetHeight < 160 && generate.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }, 'A single reference took excess space or blocked the draft action');
  return 'Draft, saved note, nested resize, parent follow, reading space and Wiki click target passed.';
}

const distDir = fileURLToPath(new URL('../dist/', import.meta.url));
const server = createAppServer({ env: {}, distDir, fetch: async () => { throw Error('No model allowed in window checks'); } });
app.whenReady().then(async () => {
  let status = 1;
  let profile, win, bridge;
  try {
    await access(distDir + 'index.html');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    profile = await mkdtemp(join(tmpdir(), 'ai4u-popup-check-'));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const preload = fileURLToPath(new URL('../desktop/preload.cjs', import.meta.url));
    win = new BrowserWindow({ show: false, width: 1440, height: 920, useContentSize: true,
      webPreferences: { partition: 'popup-check', preload, sandbox: true, backgroundThrottling: false } });
    bridge = installDesktopBridge({
      ipcMain, window: win, isLocalPage: url => url.startsWith(origin + '/'),
      wikiStore: createWikiStore({ directory: join(profile, 'wiki') }),
      knowledgeStore: createKnowledgeStore({ directory: join(profile, 'kb') }),
      backupStore: createBackupStore({ directory: join(profile, 'backups'), version: app.getVersion() }),
    });
    await win.loadURL(origin);
    console.log(await win.webContents.executeJavaScript('(' + exercise.toString() + ')()', true));
    status = 0;
  } catch (error) {
    console.error(error);
  } finally {
    bridge?.dispose();
    win?.destroy();
    server.close();
    if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(error => { console.error(error); status = 1; });
    app.exit(status);
  }
});
