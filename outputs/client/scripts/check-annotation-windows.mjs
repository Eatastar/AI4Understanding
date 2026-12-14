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

  // Include a hit near the start of a second page to check scroll tracking.
  const line = 'BT /F 14 Tf 350 44 Td (Measure this displacement.) Tj ET';
  const nextLine = 'BT /F 14 Tf 50 750 Td (Second experiment) Tj ET';
  let pdf = '%PDF-1.4\n', offsets = '';
  for (const [i, object] of [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 320] /Resources << /Font << /F 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + line.length + ' >>\nstream\n' + line + '\nendstream',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F 4 0 R >> >> /Contents 7 0 R >>',
    '<< /Length ' + nextLine.length + ' >>\nstream\n' + nextLine + '\nendstream',
  ].entries()) {
    offsets += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  pdf += 'xref\n0 8\n0000000000 65535 f \n' + offsets + 'trailer\n<< /Root 1 0 R /Size 8 >>\nstartxref\n' + pdf.length + '\n%%EOF\n';

  await el('.app-shell');
  await el('.home-setup-hint');
  const open = await el('.home-open-local');
  check(!open.closest('form') && open.getBoundingClientRect().top > find('.inquiry-search-form').getBoundingClientRect().bottom,
    'Opening a document should be separate from asking a question');
  const bounds = open.getBoundingClientRect();
  check(!find('dialog[open]') && open.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)),
    'A new reader cannot open a file before connecting a model');
  localStorage.setItem('ai4u.annotation.window-size', '{"width":700,"height":900}');
  const input = await el('input[aria-label="选择 PDF 或电子书"]');
  const transfer = new DataTransfer();
  transfer.items.add(new File([pdf], 'window-check.pdf', {type: 'application/pdf'}));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
  const source = select(await el('.document-text-layer span[role=presentation]'));
  check((await el('[data-testid="create-annotation"]')).textContent.trim() === '问 AI / 写批注', 'Incorrect source action');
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
  const pendingNote = draft.querySelector('textarea').value;
  await click(root + ' .annotation-delete-button');
  const confirmation = await el('dialog.action-confirm[open]');
  check(confirmation.matches(':modal') && confirmation.getAttribute('role') === 'alertdialog', 'Expected an in-app modal');
  check(!confirmation.textContent.includes('同时移除'), 'An empty branch must not show zero counts');
  check(document.activeElement === confirmation.querySelector('.secondary-button'), 'Delete must initially focus Cancel');
  await action(confirmation, '取消');
  await wait(() => !find('dialog.action-confirm[open]'), 'Annotation confirmation remained open');
  check(draft.querySelector('textarea').value === pendingNote && find('.pdf-highlight-box'), 'Cancelled deletion lost a draft or highlight');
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
  await action(parent, '追问 / 写批注');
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
  const composer = ' .sub-annotation-composer textarea';
  type(await el(root + composer), 'Unsent parent question');
  type(await el(child + composer), 'Unsent child question');
  await action(sub, '关闭子批注');
  await action(parent, '关闭批注');
  await wait(() => !find(root), 'Parent still open');
  await click('.reader-note-results li > button');
  check((await el(root + composer)).value === 'Unsent parent question', 'Lost the parent draft');
  await click(root + ' [data-sub-annotation-marker]');
  check((await el(child + composer)).value === 'Unsent child question', 'Lost the child draft');
  await click(root + ' .annotation-delete-button');
  const branch = await el('dialog.action-confirm[open]');
  check(branch.textContent.includes('1 条子批注') && !branch.textContent.includes('0 轮追问'), 'Wrong deletion scope');
  await action(branch, '取消');
  await wait(() => !find('dialog.action-confirm[open]'), 'Branch confirmation remained open');
  check((await el(child + composer)).value === 'Unsent child question', 'Cancelled branch deletion lost child draft');
  await action(await el(child), '关闭子批注');
  await action(await el(root + ' .annotation-chat-action'), '整理到 Wiki');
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
  await action(document, '取消新建');
  const cancel = await el('dialog.action-confirm[open] .secondary-button');
  check(document.activeElement === cancel, 'Discard must initially focus Cancel');
  cancel.click();
  await wait(() => !find('dialog.action-confirm[open]'), 'Discard confirmation remained open');
  check(find('.wiki-ai-edit textarea')?.value === 'Organize this note', 'Unconfirmed discard lost the instruction');
  const body = await el('.wiki-editor-content [contenteditable=true]');
  body.focus();
  document.execCommand('insertText', false, 'A saved observation.');
  body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
  await wait(() => find('.wiki-page-actions [role=status]')?.textContent === '已保存', 'Keyboard save failed');
  await click('.wiki-nav-current');
  await click('.wiki-entry-row');
  await wait(() => find('.wiki-prose')?.textContent.includes('A saved observation.'), 'Saved text did not survive reopening');
  await action(document, '返回阅读器');
  if (!find('.reader-navigation:not([hidden])')) await action(document, '文档导航');
  await click('[data-reader-tab=search]');
  const search = await el('.reader-navigation-search input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Second experiment');
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await click('.reader-search-results button');
  await el('[data-pdf-page="2"] .reader-search-marker');
  await action(document, '文档导航');
  await wait(() => {
    const marker = find('[data-pdf-page="2"] .reader-search-marker')?.getBoundingClientRect();
    const viewport = find('.document-reader-viewport').getBoundingClientRect();
    const page = find('[data-reader-page="1"] .reader-page-body').getBoundingClientRect();
    return marker && marker.top >= viewport.top && marker.bottom <= viewport.bottom &&
      page.top <= viewport.top + 121 && find('input[aria-label="文档页码"]').value === '2';
  }, 'A search hit near the page header left the toolbar on the previous page');
  return 'First launch, drafts, nested resize, parent follow, reading space, Wiki, keyboard save and search location passed.';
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
