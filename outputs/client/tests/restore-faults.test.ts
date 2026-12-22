import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { createWorkspace, makeId } from '../src/domain/workspace';
import { getDocumentBytes, importWorkspaceWithFiles, loadWorkspace, restoreKnowledge, saveWorkspace } from '../src/adapters/storage';
import { snapshotKnowledge } from '../src/adapters/knowledge-backup';
import { KnowledgeCheckpointError, writeLocalCheckpoint } from '../src/adapters/checkpoint';
import { pendingKnowledgeId, PendingKnowledgeRestore } from '../src/adapters/record-store';
import type { DesktopBridge } from '../src/adapters/desktop';
const require = createRequire(import.meta.url);
const { createWikiStore } = require('../server/storage/wiki-store.cjs');
const { createKnowledgeStore } = require('../server/storage/knowledge-store.cjs');

test('restore failures across IndexedDB, Wiki histories and saved cards', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'ai4u-synthetic-restore-'));
  const db = new Dexie('margin-chat-workspace');
  db.version(1).stores({ workspaces: 'id' }); db.version(2).stores({ workspaces: 'id', documents: 'id' });
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(async () => {
    db.close();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    await fs.rm(dir, { recursive: true, force: true });
  });
  const draft = (title: string) => ({ title, domains: [], body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }] } });
  const source = createWikiStore({ directory: join(dir, 'source') });
  const first = await source.save({ expectedRevision: 0, draft: draft('First synthetic page') });
  await source.save({ id: first.page.id, expectedRevision: 1, draft: draft('Updated synthetic page') });
  await source.save({ expectedRevision: 0, draft: draft('Second synthetic page') });
  const history = await source.exportHistory();
  const incoming = createWorkspace(), owner = incoming.conversations[0];
  const bytes = new TextEncoder().encode('%PDF-1.5\nSynthetic attachment');
  const docId = makeId(), page = { pageNumber: 1, messageId: makeId(), versionId: makeId(), text: 'Synthetic source.' };
  owner.documents = [{ id: docId, name: 'test.pdf', kind: 'pdf', mimeType: 'application/pdf', size: bytes.length, createdAt: 1, pages: [page] }];
  const card = { id: 'sample-card', title: 'Sample card', content: page.text, tags: [], origin: { type: 'quote', locator: { documentId: docId, page: 1 } }, createdAt: 1, updatedAt: 1 };
  const archive = { ...incoming, knowledge: { wiki: history, cards: [card] }, documentFiles: [{ documentId: docId, data: Buffer.from(bytes).toString('base64') }] };
  for (const fault of ['bad-card', 'bad-revision', 'bad-file', 'attachment-quota', 'header-quota', 'wiki-rename', 'card-rename', 'lost-reply', 'standalone']) await t.test(fault, async () => {
    const before = createWorkspace();
    await saveWorkspace(before);
    let armed = false, published = 0;
    const io = { ...fs, async rename(from: string, to: string) {
      if (armed && ((fault === 'wiki-rename' && basename(from).startsWith('.import-') && ++published === 2)
        || ((fault === 'standalone' || fault === 'card-rename') && basename(to) === 'cards.json'))) throw Error('simulated disk failure');
      return fs.rename(from, to);
    }};
    const wiki = createWikiStore({ directory: join(dir, fault, 'wiki'), io });
    const cards = createKnowledgeStore({ directory: join(dir, fault, 'cards'), io });
    const local = await wiki.save({ expectedRevision: 0, draft: draft('Local original') });
    await cards.save({ title: 'Local', content: 'Original', tags: [], origin: { type: 'quote' } });
    const bridge = { wiki: { ...wiki, async importHistory(pages: unknown, raw: string, validateOnly?: boolean) {
      await wiki.importWithCards(pages, raw, cards, validateOnly === true);
      if (armed && fault === 'lost-reply' && !validateOnly) throw Error('renderer lost the receipt');
    } }, knowledge: cards };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { learnSomething: bridge } });
    const input = structuredClone(archive);
    if (fault === 'bad-card') input.knowledge.cards[0].title = '';
    if (fault === 'bad-revision') input.knowledge.wiki[0].revision = 99;
    if (fault === 'bad-file') input.documentFiles[0].data = '';
    const original = structuredClone(input), fileCount = await db.table('documents').count();
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key?) {
      if (armed && ((fault === 'attachment-quota' && this.name === 'documents') || (fault === 'header-quota' && value.id === 'current'))) throw new DOMException('simulated quota', 'QuotaExceededError');
      return key === undefined ? put.call(this, value) : put.call(this, value, key);
    };
    armed = true;
    try {
      const operation = fault === 'standalone' ? restoreKnowledge(input.knowledge) : importWorkspaceWithFiles(input, before);
      await assert.rejects(operation);
    } finally { IDBObjectStore.prototype.put = put; }
    assert.deepEqual(input, original);
    const pending = await db.table('workspaces').get(pendingKnowledgeId);
    if (fault.endsWith('quota') || fault.startsWith('bad-')) {
      assert.equal(pending, undefined);
      assert.deepEqual(await loadWorkspace(), before);
      assert.equal(await db.table('documents').count(), fileCount);
      assert.equal((await wiki.exportHistory()).length, 1);
      assert.equal((await cards.list()).cards.length, 1);
      return;
    }
    assert.ok(pending);
    if (fault !== 'lost-reply') {
      assert.equal((await wiki.exportHistory()).length, 1);
      assert.equal((await cards.list()).cards.length, 1);
    }
    await assert.rejects(saveWorkspace(before), PendingKnowledgeRestore);
    armed = false;
    const resumed = await loadWorkspace();
    assert.equal(await db.table('workspaces').get(pendingKnowledgeId), undefined);
    assert.deepEqual(await loadWorkspace(), resumed);
    assert.equal((await wiki.exportHistory()).length, 4);
    assert.deepEqual(await wiki.revision({ id: local.page.id, revision: 1 }), local.page);
    assert.equal((await cards.list()).cards.length, 2);
    if (fault === 'standalone') assert.deepEqual(resumed, before);
    else {
      assert.equal(resumed.conversations.length, before.conversations.length + 1);
      const restored = resumed.conversations.at(-1)!.documents![0];
      assert.deepEqual(await getDocumentBytes(restored.id), bytes);
      assert.equal((await cards.list()).cards.find((c: any) => c.id === card.id).origin.locator.documentId, restored.id);
    }
  });
});

test('an unreadable Wiki blocks a protected open before any backup write and preserves the original error', async () => {
  const fault = new Error('synthetic unreadable history');
  let writes = 0;
  const bridge = {
    wiki: { snapshotWithCards: async () => { throw fault; } }, knowledge: {},
    backups: { write: async () => { writes++; } },
  } as unknown as DesktopBridge;
  await assert.rejects(writeLocalCheckpoint(createWorkspace(), { upgrade: true }, bridge),
    error => error instanceof KnowledgeCheckpointError && error.cause === fault);
  await assert.rejects(writeLocalCheckpoint(createWorkspace(), {}, bridge), error => error === fault);
  assert.equal(writes, 0);
});

test('a full export rejects an unavailable store or a silently recovered card copy', async () => {
  const wiki = { exportHistory: async () => [] };
  await assert.rejects(snapshotKnowledge({ wiki } as unknown as DesktopBridge), /完整备份/);
  await assert.rejects(snapshotKnowledge({ wiki, knowledge: { list: async () => ({ cards: [], recovered: true }) } } as unknown as DesktopBridge), /回退副本/);
});

test('a conflicting saved card and its Wiki citation survive a repeated restore together', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'ai4u-synthetic-card-conflict-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const wiki = createWikiStore({ directory: join(dir, 'wiki') });
  const cards = createKnowledgeStore({ directory: join(dir, 'cards') });
  const local = (await cards.save({ title: 'Local', content: 'Local edit', tags: [], origin: { type: 'synthesis' } })).cards[0];
  const incoming = { ...local, content: 'Independently edited copy' };
  const source = createWikiStore({ directory: join(dir, 'source') });
  const original = await source.save({ expectedRevision: 0, draft: { title: 'Citation', domains: [], body: {type:'doc',content:[{type:'paragraph',content:[{type:'sourceCite',attrs:{refId:JSON.stringify(['card', local.id]),sourceId:local.id,label:'Staged material',locator:{}}}]}]}} });
  const history = await source.exportHistory();
  for (let i = 0; i < 2; i++) await wiki.importWithCards(history, JSON.stringify([incoming]), cards, false);
  const library = (await cards.list()).cards;
  assert.equal(library.length, 2);
  assert.deepEqual(library.find((c: any) => c.id === local.id), local);
  const imported = library.find((c: any) => c.content === incoming.content);
  const cite = (await wiki.list())[0].page.body.content[0].content[0].attrs;
  assert.deepEqual(JSON.parse(cite.refId), ['card', imported.id]); assert.equal(cite.sourceId, imported.id);
  assert.equal((await wiki.exportHistory()).length, 1);
  await source.save({ id: original.page.id, expectedRevision: 1, draft: { ...original.page, title: 'Revision 2' } });
  const sourceDir = join(dir, 'source', 'pages', original.page.id);
  const firstFile = (await fs.readdir(sourceDir)).find(n => n.startsWith('r1-'))!;
  await fs.rename(join(sourceDir, firstFile), join(dir, 'disconnected-revision'));
  await assert.rejects(source.exportHistory(), /版本历史不完整/);
});
