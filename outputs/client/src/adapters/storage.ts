import { prepareKnowledge, type KnowledgeBackup } from './knowledge-backup';
import { captureReadingPositions, decodeReadingPositions, includeLinkedOriginals, restoreReadingPositions, type ReadingBookmark } from './backup-reading';
import { desktop, type DesktopBridge, type DocumentRead } from './desktop';
import { fileContentHash } from '../domain/local-library';
import { isEbookKind } from '../domain/types';
import { assertEbookSignature } from '../domain/ebook';
import Dexie, { type EntityTable } from 'dexie';
import type { DocumentAttachment, Workspace } from '../domain/types';
import { compactRequestCaches, validateImport, mergeImportedWorkspace } from '../domain/workspace';
import { assertWorkspaceCapacity, BackupCapacityError, binaryBackupBytes, WORKSPACE_LIMITS } from '../domain/capacity';
import { PendingKnowledgeRestore, pendingKnowledgeId, WorkspaceRecordStore } from './record-store';
import type { SavedMetadata, SavedDocument } from './record-store';
import { unpackWorkspace, WorkspaceCodec } from '../domain/workspace-codec';
import { MAX_PDF_BYTES, documentByteLimit } from '../domain/document-limits';

type ExportOptions = { compact?: boolean; knowledge?: KnowledgeBackup; readingPositions?: ReadingBookmark[] };

const database = new Dexie('margin-chat-workspace') as Dexie & { workspaces: EntityTable<SavedMetadata, 'id'>; documents: EntityTable<SavedDocument, 'id'> };
database.version(1).stores({ workspaces: 'id' });
database.version(2).stores({ workspaces: 'id', documents: 'id' });
const records = new WorkspaceRecordStore(database);
const backupCodec = new WorkspaceCodec();

// Never put the link, its path or the device preference into a portable document.
// A later preference change must not prevent editing an already admitted library.
const localReferences = new WeakSet<DocumentAttachment>();
export const checkLocalCapacity = (workspace: Workspace) => assertWorkspaceCapacity(workspace, localReferences);

/** The synchronous editor must know about links before a later edit crosses
 * the full-file limit. Only remember a validated storage row, never an ID from
 * workspace JSON. No token or file bytes are retained. */
function verifiedLink(doc: DocumentAttachment, file?: SavedDocument) {
  if (file?.link && doc.size > 0 && file.link.size === doc.size && /^[a-f0-9]{64}$/.test(file.link.hash)) {
    return file.link;
  }
}

// This is an optional capacity hint, never a prerequisite for opening a book.
// A failed lookup keeps the conservative binary estimate. Read one row at a
// time, including for libraries that still contain embedded files.
export async function rememberLocalReferences(workspace: Workspace) {
  for (const conversation of workspace.conversations) for (const doc of conversation.documents ?? []) {
    if (localReferences.has(doc)) continue;
    const row = await savedDocument(doc.id).catch(() => undefined);
    if (verifiedLink(doc, row)) localReferences.add(doc);
  }
}

async function checkFileCapacity(workspace: Workspace, writes: SavedDocument[], restoring = false) {
  const supplied = new Map(writes.map(file => [file.id, file]));
  const docs = workspace.conversations.flatMap(c => c.documents ?? []);
  const refs = new WeakSet<DocumentAttachment>();
  const include = includeLinkedOriginals();
  const confirmed: DocumentAttachment[] = [];
  for (const doc of docs) {
    const link = verifiedLink(doc, supplied.get(doc.id));
    if (link && (restoring || !include || !link.token)) { refs.add(doc); confirmed.push(doc); }
  }
  try { assertWorkspaceCapacity(workspace, refs); return confirmed; }
  catch (error) { if (!(error instanceof BackupCapacityError)) throw error; }
  // A mixed import or a new large file may need earlier attachments too.
  for (const doc of docs) if (!supplied.has(doc.id)) {
    const link = verifiedLink(doc, await savedDocument(doc.id));
    if (link && (!include || !link.token)) { refs.add(doc); confirmed.push(doc); }
  }
  assertWorkspaceCapacity(workspace, refs);
  return confirmed;
}

export async function saveDocumentBytes(id: string, bytes: Uint8Array): Promise<void> {
  if (!id || bytes.byteLength > MAX_PDF_BYTES) throw new Error('附件大小不得超过 150 MB。');
  await database.documents.put({ id, bytes: new Uint8Array(bytes) });
}

export const savedDocument = (id: string) => database.documents.get(id);
export async function readSavedDocument(saved?: SavedDocument, bridge?: DesktopBridge): Promise<DocumentRead> {
  if (!saved) return {};
  if (saved.link) {
    if (!saved.link.token) return { issue: 'missing' };
    const files = (bridge ?? desktop())?.localFiles;
    if (!files) return { issue: 'missing' };
    return files.read(saved.link).catch(() => ({ issue: 'missing' as const }));
  }
  // IndexedDB already returns an owned structured clone; do not copy the file again.
  return { bytes: saved.bytes instanceof Uint8Array ? saved.bytes : new Uint8Array(saved.bytes) };
}
export async function getDocumentBytes(id: string): Promise<Uint8Array | undefined> {
  return (await readSavedDocument(await savedDocument(id))).bytes;
}
export async function savedFingerprint(id: string, size: number) {
  const saved = await savedDocument(id);
  if (saved?.link) return saved.link.size === size ? saved.link.hash : null;
  const { bytes } = await readSavedDocument(saved);
  return bytes?.length === size ? fileContentHash(bytes) : null;
}
export async function prepareDocument(id: string, bytes: Uint8Array, file: File | undefined, hash: string): Promise<SavedDocument> {
  const token = file && await desktop()?.localFiles?.bind(file, hash).catch(() => null);
  return token ? { id, link: { token, hash, size: bytes.length } } : { id, bytes };
}

/** Relinking never writes metadata or replaces embedded bytes. The desktop verifies the
 * selected file against the stored digest, even if the old location and backup are gone. */
export async function reconnectDocument(id: string, file: File) {
  const link = (await savedDocument(id))?.link;
  if (!link) return 'embedded';
  if (file.size !== link.size) return 'failed';
  const token = await desktop()?.localFiles?.bind(file, link.hash).catch(() => null);
  if (!token) return 'failed';
  const changed = await database.transaction('rw', database.documents, async () => {
    const current = (await savedDocument(id))?.link;
    if (!current || current.token !== link.token || current.hash !== link.hash || current.size !== link.size) return false;
    await database.documents.put({ id, link: { ...current, token } });
    return true;
  });
  if (!changed) return 'failed';
  window.dispatchEvent(new CustomEvent('learn:file-reconnected', { detail: id }));
  return 'linked';
}

export async function loadWorkspace(beforeMigration?: (workspace: Workspace) => Promise<void>, beforeOpen?: (workspace: Workspace) => Promise<void>): Promise<Workspace> {
  await finishPendingKnowledge();
  const workspace = await records.load(beforeMigration, beforeOpen);
  if (workspace.conversations.some(c => c.documents?.length)) {
    let inspect = !includeLinkedOriginals();
    if (!inspect) {
      try { assertWorkspaceCapacity(workspace); }
      catch (error) { inspect = error instanceof BackupCapacityError; }
    }
    if (inspect) await rememberLocalReferences(workspace);
  }
  return workspace;
}

export async function saveWorkspace(workspace: Workspace, options: { trusted?: boolean } = {}): Promise<void> {
  // Persist only known data fields. Running copies are stored as interrupted because
  // no network request can survive a page reload; the live UI object stays untouched.
  await records.write(workspace, options);
}
export const getStorageWriteMetrics = () => records.metrics;

/** Metadata removal and removal of its unreferenced binary files succeed together. */
export async function saveWorkspaceAndPruneFiles(next: Workspace, previous: Workspace, documentWrites?: SavedDocument[]): Promise<void> {
  let links: DocumentAttachment[] = [];
  if (documentWrites?.length) links = await checkFileCapacity(next, documentWrites);
  else checkLocalCapacity(next);
  const kept = new Set(next.conversations.flatMap(c => (c.documents || []).map(d => d.id)));
  const removed = previous.conversations.flatMap(c => (c.documents || []).map(d => d.id)).filter(id => !kept.has(id));
  await records.write(next, { checkRevision: true, documentDeletes: removed, documentWrites });
  for (const doc of links) localReferences.add(doc);
}

export function exportWorkspace(workspace: Workspace, options: ExportOptions = {}): string {
  const clean = validateImport(workspace);
  const packed = options.compact ? backupCodec.pack(clean) : undefined;
  return JSON.stringify({ ...(packed ? { ...packed.header, records: packed.rows } : clean), ...(options.knowledge ? { knowledge: options.knowledge } : {}),
    ...(options.readingPositions?.length ? { readingPositions: options.readingPositions } : {}) }, null, options.compact ? undefined : 2);
}

export function parseBackupData(text: string): unknown {
  if (typeof text !== 'string' || text.length > 350_000_000) throw new Error('备份超过 350 MB，或格式无效。');
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('无法读取备份，请选择有效的 JSON 文件。'); }
  return data;
}
function unpackBackup(raw: unknown): Workspace {
  return compactRequestCaches(validateImport(raw && typeof raw === 'object' && (raw as { schemaVersion?: unknown }).schemaVersion === 2 ? unpackWorkspace(raw) : raw));
}
export function parseWorkspace(text: string): Workspace { return unpackBackup(parseBackupData(text)); }

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(binary);
}

/** Binary files are read only for a backup; streaming chat saves never clone them. */
export async function exportWorkspaceWithFiles(workspace: Workspace, options: ExportOptions = {}): Promise<string> {
  const parts: string[] = []; for await (const part of workspaceFileParts(workspace, options)) parts.push(part);
  return parts.join('');
}
export async function exportWorkspaceBlob(workspace: Workspace, options: ExportOptions = {}): Promise<Blob> {
  const parts: Blob[] = [];
  for await (const part of workspaceFileParts(workspace, options)) parts.push(new Blob([part]));
  return new Blob(parts, { type: 'application/json' });
}
async function* workspaceFileParts(workspace: Workspace, options: ExportOptions) {
  const clean = validateImport(workspace);
  const packed = options.compact ? backupCodec.pack(clean) : undefined;
  const positions = options.readingPositions ?? (options.compact ? captureReadingPositions(clean) : []);
  const metadata = { ...(packed ? { ...packed.header, records: packed.rows } : clean), ...(options.knowledge ? {knowledge: options.knowledge} : {}),
    ...(positions.length ? { readingPositions: positions } : {}) };
  const text = JSON.stringify(metadata);
  const metadataSize = new TextEncoder().encode(text).byteLength;
  const binarySize = clean.conversations.flatMap(c => c.documents || []).reduce((sum, document) => sum + binaryBackupBytes(document), 0);
  if (metadataSize + binarySize + 64 > WORKSPACE_LIMITS.backupBytes) throw new Error('完整备份超过 350 MB。请分别备份较小范围的对话，附件原文件仍保存在本机。');
  const documents = clean.conversations.flatMap(item => item.documents || []);
  yield documents.length ? text.slice(0, -1) + ',"documentFiles":[' : text;
  let index = 0;
  for (const conversation of clean.conversations) for (const document of conversation.documents || []) {
    const bytes = await getDocumentBytes(document.id);
    if (!bytes || bytes.length !== document.size) throw new Error(`无法读取附件“${document.name}”，未生成不完整备份。`);
    yield `${index++ ? ',' : ''}{"documentId":${JSON.stringify(document.id)},"data":"`;
    for (let offset = 0; offset < bytes.length; offset += 192 * 1024) {
      yield base64(bytes.subarray(offset, offset + 192 * 1024));
      if (offset % (3 * 1024 * 1024) === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    yield '"}';
  }
  if (documents.length) yield ']}';
}

export function hasLinkedOriginals(input: unknown) {
  return !!input && typeof input === 'object' && 'linkedOriginals' in input && Array.isArray(input.linkedOriginals) && input.linkedOriginals.length > 0;
}

async function decodeWorkspaceWithFiles(input: unknown) {
  const raw = (typeof input === 'string' ? parseBackupData(input) : input) as { documentFiles?: unknown; knowledge?: unknown; linkedOriginals?: unknown; readingPositions?: unknown };
  const imported = unpackBackup(raw);
  const documents = imported.conversations.flatMap(c => c.documents || []);
  const byId = new Map(documents.map(doc => [doc.id, doc]));
  const positions = decodeReadingPositions(raw.readingPositions, byId);
  const files = raw.documentFiles === undefined ? [] : raw.documentFiles;
  const links = raw.linkedOriginals === undefined ? [] : raw.linkedOriginals;
  if (!Array.isArray(files) || !Array.isArray(links) || files.length + links.length !== documents.length) throw new Error('备份缺少附件原文件，或附件列表不完整。');
  const decoded = new Map<string, SavedDocument>();
  for (const ref of links) {
    const doc = byId.get(ref?.documentId);
    if (!doc || decoded.has(doc.id) || ref.size !== doc.size || !ref.size || typeof ref.hash !== 'string' || !/^[a-f0-9]{64}$/.test(ref.hash)
      || Object.keys(ref).some(key => !['documentId', 'size', 'hash'].includes(key))) throw new Error('备份附件格式无效。');
    // A portable recovery point never conveys a filesystem path or permission.
    // Only reuse a previously authorized, identical local link in this profile.
    const existing = (await savedDocument(doc.id))?.link;
    const token = existing && existing.hash === ref.hash && existing.size === doc.size ? existing.token : '';
    decoded.set(doc.id, { id: doc.id, link: { hash: ref.hash, size: doc.size, token } });
  }
  for (const file of files) {
    if (!file || typeof file !== 'object' || typeof file.documentId !== 'string' || typeof file.data !== 'string' || decoded.has(file.documentId)) throw new Error('备份附件格式无效。');
    const document = byId.get(file.documentId);
    if (!document || file.data.length !== Math.ceil(document.size / 3) * 4 || file.data.length > Math.ceil(MAX_PDF_BYTES / 3) * 4) throw new Error('备份附件格式无效。');
    const padding = document.size % 3 === 0 ? '' : document.size % 3 === 1 ? '==' : '=';
    const contentLength = file.data.length - padding.length;
    if ((padding && !file.data.endsWith(padding)) || /[^A-Za-z0-9+/]/.test(file.data.slice(0, contentLength))) throw new Error('备份附件格式无效。');
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(document.size);
      for (let offset = 0, target = 0; offset < file.data.length; offset += 131072) {
        const part = atob(file.data.slice(offset, offset + 131072));
        for (let i = 0; i < part.length; i++) bytes[target++] = part.charCodeAt(i);
      }
    } catch { throw new Error('备份附件数据无法读取。'); }
    if (bytes.length !== document.size || bytes.length > documentByteLimit(document.kind)) throw new Error('备份附件大小与记录不一致。');
    if (isEbookKind(document.kind)) assertEbookSignature(bytes, document.kind);
    if (document.kind === 'pdf' && !new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error('备份中的 PDF 原文件无效。');
    decoded.set(document.id, { id: document.id, bytes });
  }
  return { imported, decoded: [...decoded.values()], knowledge: raw.knowledge, positions };
}

// Persist the remapped knowledge payload alongside the files and chat rows.
// A restart can replay the exact same Wiki histories and card IDs after a lost IPC reply.
function pendingEntry(archive: KnowledgeBackup | undefined, positions: ReadingBookmark[] = []) {
  return positions.length || (archive && (archive.wiki.length || archive.cards.length))
    ? { id: pendingKnowledgeId, workspace: { token: crypto.randomUUID(), archive, positions } } : undefined;
}
async function finishPendingKnowledge() {
  const row = await database.workspaces.get(pendingKnowledgeId);
  if (!row) return;
  const { token, archive, positions } = row.workspace as { token: string; archive?: KnowledgeBackup; positions?: ReadingBookmark[] };
  try {
    if (positions?.length) restoreReadingPositions(positions);
    if (archive && (archive.wiki.length || archive.cards.length)) {
      const wiki = desktop()?.wiki;
      if (!wiki) throw new Error('个人知识库不可用。');
      await wiki.importHistory(archive.wiki, JSON.stringify(archive.cards));
    }
    await database.transaction('rw', database.workspaces, async () => {
      const current = await database.workspaces.get(pendingKnowledgeId);
      if ((current?.workspace as { token?: string } | undefined)?.token === token) await database.workspaces.delete(pendingKnowledgeId);
    });
  } catch (error) { throw new PendingKnowledgeRestore(error); }
}
export async function restoreKnowledge(raw: unknown) {
  const pending = pendingEntry(await prepareKnowledge(raw));
  if (!pending) return;
  await database.transaction('rw', database.workspaces, async () => {
    if (await database.workspaces.get(pendingKnowledgeId)) throw new PendingKnowledgeRestore();
    await database.workspaces.add(pending);
  });
  await finishPendingKnowledge();
}

export async function importWorkspaceWithFiles(text: unknown, current: Workspace): Promise<Workspace> {
  const { imported, decoded, knowledge, positions } = await decodeWorkspaceWithFiles(text);
  const remapped = new Map<string, string>();
  const merged = mergeImportedWorkspace(current, imported, (oldId, newId) => remapped.set(oldId, newId), knowledge !== undefined);
  const documentWrites = decoded.map(file => ({ ...file, id: remapped.get(file.id)! }));
  const links = await checkFileCapacity(merged, documentWrites, true);
  const pending = pendingEntry(await prepareKnowledge(knowledge, remapped), positions.map(row => ({ ...row, documentId: remapped.get(row.documentId)! })));
  await records.write(merged, {
    checkRevision: true, pendingKnowledge: pending,
    documentWrites,
  });
  if (pending) await finishPendingKnowledge();
  for (const doc of links) localReferences.add(doc);
  return merged;
}

/** Recovery replaces the unreadable current record atomically with all its files.
 * The previous record is archived locally; unrelated attachments are never erased. */
export async function restoreWorkspaceWithFiles(text: unknown): Promise<Workspace> {
  const { imported, decoded, knowledge, positions } = await decodeWorkspaceWithFiles(text);
  const links = await checkFileCapacity(imported, decoded, true);
  const pending = pendingEntry(await prepareKnowledge(knowledge), positions);
  await records.write(imported, { replace: true, archive: 'recovery', pendingKnowledge: pending, documentWrites: decoded });
  if (pending) await finishPendingKnowledge();
  for (const doc of links) localReferences.add(doc);
  return imported;
}
