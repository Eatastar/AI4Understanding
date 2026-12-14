import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkspace, makeId } from '../src/domain/workspace';
import { fileContentHash, LocalDocumentIndex, localDocumentReferences } from '../src/domain/local-library';
import { exportWorkspaceWithFiles, getDocumentBytes, importWorkspaceWithFiles, loadWorkspace, prepareDocument,
  reconnectDocument, savedDocument, savedFingerprint, saveWorkspaceAndPruneFiles } from '../src/adapters/storage';
import { includeLinkedOriginals, setIncludeLinkedOriginals } from '../src/adapters/backup-reading';
import { saveReaderPosition, loadReaderPosition } from '../src/adapters/reader';
import { saveEbookPosition, loadEbookPosition } from '../src/adapters/ebook-preferences';
import { writeLocalCheckpoint } from '../src/adapters/checkpoint';
import type { LocalFileLink } from '../src/adapters/desktop';

const requireDesktop = createRequire(import.meta.url);
const { createBackupStore } = requireDesktop('../desktop/backup-store.cjs');
const { createLinkedFiles } = requireDesktop('../desktop/linked-files.cjs');
const bytes = new TextEncoder().encode('%PDF-1.7\n' + 'Paper bridge. '.repeat(20000) + '1 N');
const different = bytes.slice(); different[different.length - 3] = 57;
const hash = fileContentHash(bytes);
// Opaque stand-in for the OS store. The desktop test uses real system encryption.
function vault() {
  const values = new Map<string, string>();
  return { isEncryptionAvailable: () => true,
    encryptString(value: string) { const token = makeId(); values.set(token, value); return Buffer.from(token); },
    decryptString(token: Buffer) { return values.get(token.toString()); } };
}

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

test('disk reads require a sealed selection and an exact match, even after same-size replacement', () => fixture(async root => {
  const path = join(root, 'paper.pdf'), safeStorage = vault();
  const local = createLinkedFiles({ safeStorage });
  await fs.writeFile(path, bytes);
  const input = { path, hash, size: bytes.length };
  const ref = { hash, size: bytes.length, token: await local.bind(input) };
  assert(ref.token);
  assert.deepEqual(await local.read(ref), { bytes });
  assert.deepEqual(await local.read({ ...input, token: 'forged' }), { issue: 'missing' });
  assert.equal(await local.bind({ ...input, path: 'relative.pdf' }), null);
  assert.equal(await createLinkedFiles({ safeStorage: { isEncryptionAvailable: () => false } }).bind(input), null);
  assert.equal(await createLinkedFiles({ safeStorage: { ...safeStorage, getSelectedStorageBackend: () => 'basic_text' } }).bind(input), null);
  await fs.writeFile(path, different);
  assert.deepEqual(await local.read(ref), { issue: 'changed' });
  assert.deepEqual(await local.read({ ...ref, hash: fileContentHash(different) }), { issue: 'missing' });
  assert.equal(await local.bind(input), null);
  await fs.writeFile(path, bytes.subarray(0, 10));
  assert.deepEqual(await local.read(ref), { issue: 'changed' });
  await fs.rename(path, join(root, 'moved.pdf'));
  assert.deepEqual(await local.read(ref), { issue: 'missing' });
}));

test('offline identity, verified backup reuse, repair, self-contained export, and no conversion of old copies', () => fixture(async root => {
  const directory = join(root, 'backups'), store = createBackupStore({ directory });
  const location = join(root, 'original.pdf'), moved = join(root, 'moved.pdf');
  await fs.writeFile(location, bytes);
  const local = createLinkedFiles({ safeStorage: vault(), readAttachment: store.readAttachment });
  let chunks = 0;
  const bridge = {
    localFiles: { bind: (file: File, hash: string) => local.bind({ path: join(root, file.name), hash, size: file.size }),
      read: (link: LocalFileLink) => local.read(link) },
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
