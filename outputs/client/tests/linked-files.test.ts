import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkspace, makeId } from '../src/domain/workspace';
import { fileContentHash, LocalDocumentIndex, localDocumentReferences } from '../src/domain/local-library';
import { checkLocalCapacity, exportWorkspaceWithFiles, getDocumentBytes, importWorkspaceWithFiles, loadWorkspace, prepareDocument, restoreWorkspaceWithFiles,
  reconnectDocument, savedDocument, savedFingerprint, saveWorkspaceAndPruneFiles } from '../src/adapters/storage';
import { includeLinkedOriginals, setIncludeLinkedOriginals } from '../src/adapters/backup-reading';
import { saveReaderPosition, loadReaderPosition } from '../src/adapters/reader';
import { saveEbookPosition, loadEbookPosition } from '../src/adapters/ebook-preferences';
import { writeLocalCheckpoint } from '../src/adapters/checkpoint';
import type { LocalFileLink } from '../src/adapters/desktop';

const require = createRequire(import.meta.url);
const { createBackupStore } = require('../server/storage/backup-store.cjs');
const bytes = new TextEncoder().encode('%PDF-1.7\n' + 'Paper bridge. '.repeat(20000) + '1 N');
const different = bytes.slice(); different[different.length - 3] = 57;
const hash = fileContentHash(bytes);
test('linked-original preference protects previous full points and never reads omitted files, even during upgrades', () => fixture(async root => {
  const values = new Map<string, string>(), folder = join(root, 'backups');
  const store = createBackupStore({ directory: folder, retain: 1 });
  let reads = 0, reuses = 0;
  const bridge = {
    localFiles: { read: async () => { reads++; return { bytes }; } },
    wiki: { exportHistory: async () => [], importHistory: async () => {} }, knowledge: { list: async () => ({ cards: [] }) },
    backups: { ...store, reuse: (x: unknown) => { reuses++; return store.reuse(x); } },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value),
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { learnSomething: bridge }) });
  try {
    assert.equal(includeLinkedOriginals(), true);
    const workspace = createWorkspace(), id = makeId(), embedded = makeId();
    const token = 'private-link-token';
    const doc = { id, name: 'Bridge.pdf', size: bytes.length, kind: 'pdf' as const, mimeType: 'application/pdf', createdAt: 1,
      pages: [1, 2, 3].map(pageNumber => ({ pageNumber, messageId: makeId(), versionId: makeId(), text: 'Paper bridge.' })) };
    const text = new TextEncoder().encode('A legacy text attachment');
    workspace.conversations[0].documents = [doc, { id: embedded, name: 'Paper.txt', kind: 'text', size: text.length, mimeType: 'text/plain', createdAt: 2,
      pages: [{ pageNumber: 1, messageId: makeId(), versionId: makeId(), text: 'A legacy text attachment' }] }];
    await saveWorkspaceAndPruneFiles(workspace, await loadWorkspace(), [{ id, link: { token, hash, size: bytes.length } }, { id: embedded, bytes: text }]);
    const full = await writeLocalCheckpoint(workspace);
    const before = await fs.readFile(join(folder, full.id));
    assert.equal(reads, 1);
    setIncludeLinkedOriginals(false);
    assert.equal(includeLinkedOriginals(), false);
    const position = { pageIndex: 2, zoom: 1.5, view: 'original' as const, layout: 'paged' as const, scrollX: .25, scrollY: .75 };
    for (let i = 0; i < 6; ++i) {
      saveReaderPosition(id, { ...position, pageIndex: i % 3 });
      await writeLocalCheckpoint(workspace, { upgrade: i < 3 });
    }
    assert.equal(reads, 1);
    assert.equal(reuses, 1);
    const entries = await store.list();
    assert.equal(entries.filter((e: any) => e.linkedOriginals).length, 3);
    assert.equal(entries.filter((e: any) => e.linkedOriginals && e.baseline).length, 2);
    assert.deepEqual(await fs.readFile(join(folder, full.id)), before);
    assert.deepEqual(await fs.readFile(join(folder, 'Attachments', hash + '.bin')), Buffer.from(bytes));
    const point = entries[0], raw = await store.read(point.id);
    assert(!raw.includes(token));
    const data = JSON.parse(raw);
    assert.deepEqual(data.linkedOriginals, [{ documentId: id, size: bytes.length, hash }]);
    assert.deepEqual(data.readingPositions, [{ documentId: id, position }]);
    assert.equal(data.documentFiles.length, 1);
    assert.equal(data.documentFiles[0].documentId, embedded);
    const manual = JSON.parse(await exportWorkspaceWithFiles(workspace, { compact: true }));
    assert.equal(manual.documentFiles.length, 2);
    assert.equal(manual.linkedOriginals, undefined);
    assert.deepEqual(manual.readingPositions, data.readingPositions);
    const ref = data.linkedOriginals[0];
    for (const wrong of [[], [{ ...ref, hash: '../file' }], [{ ...ref, size: 1 }], [{ ...ref, token }], [{ ...ref, documentId: embedded }]]) {
      await assert.rejects(importWorkspaceWithFiles({ ...data, linkedOriginals: wrong }, workspace), /附件/);
    }
    await assert.rejects(importWorkspaceWithFiles({ ...data, readingPositions: [{ documentId: 'foreign', position }] }, workspace), /阅读进度/);
    const merged = await importWorkspaceWithFiles(data, workspace);
    const second = localDocumentReferences(merged).find(r => r.document.kind === 'pdf' && r.document.id !== id)!.document;
    assert.deepEqual(loadReaderPosition(second.id, 3, 'pdf'), position);
    assert.equal((await savedDocument(second.id))?.link?.token, token);
    setIncludeLinkedOriginals(true);
    const after = await writeLocalCheckpoint(merged);
    assert(!after.linkedOriginals);
    assert.equal(JSON.parse(await store.read(after.id)).documentFiles.length, 4);
    assert.equal((await fs.readdir(join(folder, 'Attachments'))).length, 2);
    await saveWorkspaceAndPruneFiles(createWorkspace(), merged);
  } finally { Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'localStorage'); }
}));

test('large reference-only files, mixed streams and upgrades respect the actual checkpoint budget', () => fixture(async root => {
  const values = new Map<string,string>(), store = createBackupStore({ directory: root, version: 'test-release' });
  const bridge = {
    localFiles: { read: async () => { throw Error('must not read'); } }, backups: store,
    wiki: { exportHistory: async () => [], importHistory: async () => {} }, knowledge: { list: async () => ({ cards: [] }) },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k:string) => values.get(k) ?? null, setItem: (k:string,v:string) => values.set(k,v),
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { learnSomething: bridge }) });
  try {
    const initial = await loadWorkspace(), workspace = createWorkspace();
    const docs = [1,2].map(i => ({ id: makeId(), name: 'Paper'+i+'.pdf', size: 126*1024*1024, mimeType: 'application/pdf',
      kind:'pdf' as const, createdAt:1, pages:[{ pageNumber:1, text:'Test', messageId:makeId(), versionId:makeId() }] }));
    workspace.conversations[0].documents = docs;
    const links = docs.map(d => ({ id:d.id, link:{ token:'local-grant', hash, size:d.size } }));
    setIncludeLinkedOriginals(true);
    await assert.rejects(saveWorkspaceAndPruneFiles(workspace, initial, links), /350 MB/);
    setIncludeLinkedOriginals(false);
    await assert.rejects(saveWorkspaceAndPruneFiles(workspace, initial), /350 MB/);
    await saveWorkspaceAndPruneFiles(workspace, initial, links);
    checkLocalCapacity(workspace);
    const point = await writeLocalCheckpoint(workspace), text = await store.read(point.id);
    assert(point.linkedOriginals);
    assert.equal(JSON.parse(text).linkedOriginals.length, 2);
    assert(!text.includes('local-grant') && !text.includes('documentFiles'));
    await assert.rejects(exportWorkspaceWithFiles(workspace,{compact:true}), /350 MB/);
    setIncludeLinkedOriginals(true);
    await assert.rejects(writeLocalCheckpoint(workspace), /350 MB/);
    assert.equal(await store.read(point.id), text);
    setIncludeLinkedOriginals(false);

    const embedded = { ...docs[0], id:makeId(), size:bytes.length,
      pages:[{...docs[0].pages[0],messageId:makeId(),versionId:makeId()}] };
    const mixed=structuredClone(workspace);
    mixed.conversations[0].documents!.push(embedded);
    await saveWorkspaceAndPruneFiles(mixed, workspace, [{id:embedded.id,bytes}]);
    const checkpoint = await writeLocalCheckpoint(mixed, { upgrade:true });
    assert(checkpoint.baseline && checkpoint.linkedOriginals);
    assert.equal(await store.upgradeNeeded(), false);
    const raw = await store.read(checkpoint.id), data = JSON.parse(raw);
    assert.equal(data.linkedOriginals.length, 2);
    assert.equal(data.documentFiles.length, 1);
    assert.equal(data.documentFiles[0].documentId, embedded.id);
    const {documentFiles, ...metadata} = data;
    const files = [{documentId:embedded.id,size:embedded.size}];
    await assert.rejects(store.begin({metadata:JSON.stringify(metadata),files:[...files,{documentId:docs[0].id,size:docs[0].size}]}), /附件/);
    await assert.rejects(store.begin({metadata:JSON.stringify(metadata),files:[]}), /附件/);
    const bad = structuredClone(metadata); bad.linkedOriginals[0].token = 'not portable';
    await assert.rejects(store.begin({metadata:JSON.stringify(bad),files}), /附件/);
    const empty = createWorkspace();
    await saveWorkspaceAndPruneFiles(empty, mixed);
    values.clear();
    const restored = await restoreWorkspaceWithFiles(raw);
    checkLocalCapacity(restored);
    checkLocalCapacity(await loadWorkspace());
    assert.equal((await savedDocument(docs[0].id))?.link?.token, '');
    assert.deepEqual(await getDocumentBytes(embedded.id), bytes);
    const merged = await importWorkspaceWithFiles(text, restored);
    assert.equal(merged.conversations.flatMap(c=>c.documents??[]).length, 5);
    checkLocalCapacity(merged);
    const again = await store.read((await writeLocalCheckpoint(merged)).id);
    assert.equal(JSON.parse(again).linkedOriginals.length, 4);
    await saveWorkspaceAndPruneFiles(createWorkspace(), merged);
  } finally { Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'localStorage'); }
}));

test('growing notes can cross the hypothetical full-file budget without losing link exemptions after restart', async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:{ getItem:()=> 'false' } });
  try {
    const initial=await loadWorkspace(), workspace=createWorkspace();
    const docs=[1,2].map(i=>({id:makeId(),name:'File'+i+'.pdf',size:125*1024*1024,kind:'pdf' as const,
      mimeType:'application/pdf',createdAt:1,pages:[{pageNumber:1,messageId:makeId(),versionId:makeId(),text:'Selected'}]}));
    workspace.conversations[0].documents=docs;
    await saveWorkspaceAndPruneFiles(workspace,initial,docs.map(d=>({id:d.id,link:{size:d.size,hash,token:'local'}})));
    for(const w of [workspace,await loadWorkspace()]) {
      const c=w.conversations[0];
      checkLocalCapacity({...w,conversations:[{...c,annotations:[{id:makeId(),messageId:docs[0].pages[0].messageId,
        versionId:docs[0].pages[0].versionId,conversationId:c.id,quote:'Selected',anchor:{},color:'#ff0',status:'noted',
        question:'',answer:'',edited:false,createdAt:1,updatedAt:1,note:'N'.repeat(500_000)}]}]});
    }
    await saveWorkspaceAndPruneFiles(createWorkspace(),workspace);
  } finally { Reflect.deleteProperty(globalThis,'localStorage'); }
});

test('a new unlinked recovery preserves the ebook chapter and fingerprint without any backup binary or file grant', () => fixture(async root => {
  const id = makeId(), values = new Map<string, string>(), store = createBackupStore({ directory: root });
  const bridge = {
    localFiles: { read: () => { throw Error('must never read'); } },
    wiki: { exportHistory: async () => [], importHistory: async () => {} }, knowledge: { list: async () => ({ cards: [] }) }, backups: store,
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value),
  } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { learnSomething: bridge }) });
  try {
    setIncludeLinkedOriginals(false);
    const workspace = createWorkspace();
    workspace.conversations[0].documents = [{ id, name: 'Chapters.epub', kind: 'epub', size: bytes.length, mimeType: 'application/epub+zip', createdAt: 1,
      pages: [1, 2].map(pageNumber => ({ pageNumber, messageId: makeId(), versionId: makeId(), text: 'Chapter.' })) }];
    await saveWorkspaceAndPruneFiles(workspace, await loadWorkspace(), [{ id, link: { token: 'not-exported', hash, size: bytes.length } }]);
    const position = { chapter: 1, block: 6, offset: .1, fraction: .55, zoom: 1.25, horizontal: .2 };
    saveEbookPosition(id, position);
    const entry = await writeLocalCheckpoint(workspace, { upgrade: true });
    assert(entry.linkedOriginals);
    assert(!(await fs.readdir(root)).includes('Attachments'));
    const data = await store.read(entry.id);
    const empty = createWorkspace();
    await saveWorkspaceAndPruneFiles(empty, workspace);
    values.clear();
    const recovered = await importWorkspaceWithFiles(data, empty);
    assert(includeLinkedOriginals());
    assert.deepEqual(loadEbookPosition(id, 2), position);
    assert.equal(await savedFingerprint(id, bytes.length), hash);
    assert.equal(await getDocumentBytes(id), undefined);
    assert.equal((await savedDocument(id))?.link?.token, '');
    assert((await writeLocalCheckpoint(recovered)).linkedOriginals);
    await assert.rejects(exportWorkspaceWithFiles(recovered), /未生成不完整备份/);
    await saveWorkspaceAndPruneFiles(createWorkspace(), recovered);
  } finally { Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'localStorage'); }
}));
async function fixture(run: (root: string) => Promise<void>) {
  const root = await fs.mkdtemp(join(tmpdir(), 'synthetic-linked-paper-'));
  try { await run(root); } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('offline identity, verified backup reuse, repair, self-contained export, and no conversion of old copies', () => fixture(async root => {
  const directory = join(root, 'backups'), store = createBackupStore({ directory });
  const location = join(root, 'original.pdf'), moved = join(root, 'moved.pdf');
  await fs.writeFile(location, bytes);
  // Simulate the native file grant for this fixture only. The client sees opaque tokens.
  const grants = new Map<string, string>([['original.pdf', location], ['moved.pdf', moved]]);
  const tokens = new Map<string, string>();
  let chunks = 0;
  const bridge = {
    localFiles: {
      async bind(file: File, hash: string) {
        const path = grants.get(file.name);
        if (!path || fileContentHash(await fs.readFile(path)) !== hash) return null;
        const token = makeId();
        tokens.set(token, path);
        return token;
      },
      async read(link: LocalFileLink) {
        const path = tokens.get(link.token);
        const data = path && await fs.readFile(path);
        if (data && fileContentHash(data) === link.hash) return { bytes: new Uint8Array(data) };
        return { issue: 'changed', bytes: await store.readAttachment({ hash: link.hash, size: link.size }) };
      },
    },
    wiki: { exportHistory: async () => [] }, knowledge: { list: async () => ({ cards: [] }) },
    backups: { ...store, append(input: unknown) { chunks++; return store.append(input); } },
  };
  const win = Object.assign(new EventTarget(), { learnSomething: bridge });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  try {
    const previous = await loadWorkspace(), workspace = createWorkspace(), id = makeId();
    workspace.conversations[0].documents = [{ id, name: 'original.pdf', size: bytes.length, kind: 'pdf', mimeType: 'application/pdf', createdAt: 1,
      pages: [{ pageNumber: 1, messageId: makeId(), versionId: makeId(), text: 'Paper bridge.' }] }];
    const file = new File([bytes], 'original.pdf');
    const saved = await prepareDocument(id, bytes, file, hash);
    assert(saved.link);
    assert.equal((await prepareDocument(id, bytes, undefined, hash)).bytes, bytes);
    await saveWorkspaceAndPruneFiles(workspace, previous, [saved]);
    assert.equal((await savedDocument(id))?.bytes, undefined);
    const checkpoint = await writeLocalCheckpoint(workspace);
    assert(chunks > 1);
    chunks = 0;
    await fs.rename(location, moved);
    await fs.writeFile(location, different);
    assert.deepEqual(await getDocumentBytes(id), bytes);
    await writeLocalCheckpoint(workspace);
    assert.equal(chunks, 0);
    assert.deepEqual(await fs.readdir(join(directory, 'Attachments')), [hash + '.bin']);
    const exported = await exportWorkspaceWithFiles(workspace);
    for (const text of [exported, await store.read(checkpoint.id)]) {
      assert(!text.includes(saved.link.token) && !text.includes('localDocument') && !text.includes(root));
      assert.deepEqual(Buffer.from(JSON.parse(text).documentFiles[0].data, 'base64'), Buffer.from(bytes));
    }
    await fs.writeFile(join(directory, 'Attachments', hash + '.bin'), different);
    assert.equal(await getDocumentBytes(id), undefined);
    await assert.rejects(exportWorkspaceWithFiles(workspace), /未生成不完整备份/);
    await assert.rejects(writeLocalCheckpoint(workspace), /未生成不完整备份/);
    const index = new LocalDocumentIndex(savedFingerprint);
    assert.equal(await index.find(different, 'pdf', localDocumentReferences(workspace), getDocumentBytes), null);
    assert.equal((await index.find(bytes, 'pdf', localDocumentReferences(workspace), getDocumentBytes))?.document.id, id);
    assert.equal(await reconnectDocument(id, file), 'failed');
    assert.deepEqual(await savedDocument(id), saved);
    const right = new File([bytes], 'moved.pdf');
    assert.equal(await reconnectDocument(id, right), 'linked');
    assert.deepEqual(await loadWorkspace(), workspace);
    assert.deepEqual(await getDocumentBytes(id), bytes);
    await writeLocalCheckpoint(workspace);
    assert(chunks > 1); assert.deepEqual(await fs.readFile(join(directory, 'Attachments', hash + '.bin')), Buffer.from(bytes));
    const merged = await importWorkspaceWithFiles(exported, workspace);
    const copy = localDocumentReferences(merged).find(r => r.document.id !== id)!.document;
    assert.equal(await reconnectDocument(copy.id, right), 'embedded');
    assert.deepEqual(await savedDocument(copy.id), { id: copy.id, bytes });
    assert((await savedDocument(id))!.link);
    await saveWorkspaceAndPruneFiles(createWorkspace(), merged);
    assert.equal(await savedDocument(id), undefined);
    assert.deepEqual(await fs.readFile(moved), Buffer.from(bytes));
    assert.deepEqual(await fs.readFile(location), Buffer.from(different));
  } finally { Reflect.deleteProperty(globalThis, 'window'); }
}));
