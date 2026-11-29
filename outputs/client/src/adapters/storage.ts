import { prepareKnowledge, type KnowledgeBackup } from './knowledge-backup';
import { desktop } from './desktop';
import { isEbookKind } from '../domain/types';
import { assertEbookSignature } from '../domain/ebook';
import Dexie, { type EntityTable } from 'dexie';
import type { Workspace } from '../domain/types';
import { compactRequestCaches, validateImport, mergeImportedWorkspace } from '../domain/workspace';
import { assertWorkspaceCapacity } from '../domain/capacity';
import { PendingKnowledgeRestore, pendingKnowledgeId, WorkspaceRecordStore } from './record-store';
import type { SavedMetadata, SavedDocument } from './record-store';
import { unpackWorkspace, WorkspaceCodec } from '../domain/workspace-codec';
import { MAX_PDF_BYTES, documentByteLimit } from '../domain/document-limits';

type ExportOptions = { compact?: boolean; knowledge?: KnowledgeBackup };

const database = new Dexie('margin-chat-workspace') as Dexie & { workspaces: EntityTable<SavedMetadata, 'id'>; documents: EntityTable<SavedDocument, 'id'> };
database.version(1).stores({ workspaces: 'id' });
database.version(2).stores({ workspaces: 'id', documents: 'id' });
const records = new WorkspaceRecordStore(database);
const backupCodec = new WorkspaceCodec();

export async function saveDocumentBytes(id: string, bytes: Uint8Array): Promise<void> {
  if (!id || bytes.byteLength > MAX_PDF_BYTES) throw new Error('附件大小不得超过 150 MB。');
  await database.documents.put({ id, bytes: new Uint8Array(bytes) });
}

export async function getDocumentBytes(id: string): Promise<Uint8Array | undefined> {
  const saved = await database.documents.get(id);
  // IndexedDB already returns an owned structured clone; do not copy the file again.
  return saved ? saved.bytes instanceof Uint8Array ? saved.bytes : new Uint8Array(saved.bytes) : undefined;
}

export async function loadWorkspace(beforeMigration?: (workspace: Workspace) => Promise<void>, beforeOpen?: (workspace: Workspace) => Promise<void>): Promise<Workspace> {
  await finishPendingKnowledge();
  return records.load(beforeMigration, beforeOpen);
}

export async function saveWorkspace(workspace: Workspace, options: { trusted?: boolean } = {}): Promise<void> {
  // Persist only known data fields. Running copies are stored as interrupted because
  // no network request can survive a page reload; the live UI object stays untouched.
  await records.write(workspace, options);
}
export const getStorageWriteMetrics = () => records.metrics;

/** Metadata removal and removal of its unreferenced binary files succeed together. */
export async function saveWorkspaceAndPruneFiles(next: Workspace, previous: Workspace, documentWrites?: SavedDocument[]): Promise<void> {
  const kept = new Set(next.conversations.flatMap(c => (c.documents || []).map(d => d.id)));
  const removed = previous.conversations.flatMap(c => (c.documents || []).map(d => d.id)).filter(id => !kept.has(id));
  await records.write(next, { checkRevision: true, documentDeletes: removed, documentWrites });
}

export function exportWorkspace(workspace: Workspace, options: ExportOptions = {}): string {
  const clean = validateImport(workspace);
  const packed = options.compact ? backupCodec.pack(clean) : undefined;
  return JSON.stringify({ ...(packed ? { ...packed.header, records: packed.rows } : clean), ...(options.knowledge ? { knowledge: options.knowledge } : {}) }, null, options.compact ? undefined : 2);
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
  const metadata = { ...(packed ? { ...packed.header, records: packed.rows } : clean), ...(options.knowledge ? {knowledge: options.knowledge} : {}) };
  const text = JSON.stringify(metadata);
  const metadataSize = new TextEncoder().encode(text).byteLength;
  const binarySize = clean.conversations.flatMap(c => c.documents || []).reduce((sum, document) => sum + Math.ceil(document.size / 3) * 4 + new TextEncoder().encode(JSON.stringify(document.id)).byteLength + 64, 0);
  if (metadataSize + binarySize + 64 > 350_000_000) throw new Error('完整备份超过 350 MB。请分别备份较小范围的对话，附件原文件仍保存在本机。');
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

async function decodeWorkspaceWithFiles(input: unknown) {
  const raw = (typeof input === 'string' ? parseBackupData(input) : input) as { documentFiles?: unknown; knowledge?: unknown };
  const imported = unpackBackup(raw);
  const documents = imported.conversations.flatMap(c => c.documents || []);
  const files = raw.documentFiles === undefined ? [] : raw.documentFiles;
  if (!Array.isArray(files) || files.length !== documents.length) throw new Error('备份缺少附件原文件，或附件列表不完整。');
  const decoded = new Map<string, Uint8Array>();
  for (const file of files) {
    if (!file || typeof file !== 'object' || typeof file.documentId !== 'string' || typeof file.data !== 'string' || decoded.has(file.documentId)) throw new Error('备份附件格式无效。');
    const document = documents.find(d => d.id === file.documentId);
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
    decoded.set(document.id, bytes);
  }
  return { imported, decoded, knowledge: raw.knowledge };
}

// Persist the remapped knowledge payload alongside the files and chat rows.
// A restart can replay the exact same Wiki histories and card IDs after a lost IPC reply.
function pendingEntry(archive: KnowledgeBackup | undefined) {
  return archive && (archive.wiki.length || archive.cards.length)
    ? { id: pendingKnowledgeId, workspace: { token: crypto.randomUUID(), archive } } : undefined;
}
async function finishPendingKnowledge() {
  const row = await database.workspaces.get(pendingKnowledgeId);
  if (!row) return;
  const { token, archive } = row.workspace as { token: string; archive: KnowledgeBackup };
  try {
    const wiki = desktop()?.wiki;
    if (!wiki) throw new Error('个人知识库不可用。');
    await wiki.importHistory(archive.wiki, JSON.stringify(archive.cards));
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
  const { imported, decoded, knowledge } = await decodeWorkspaceWithFiles(text);
  const remapped = new Map<string, string>();
  const merged = mergeImportedWorkspace(current, imported, (oldId, newId) => remapped.set(oldId, newId), knowledge !== undefined);
  assertWorkspaceCapacity(merged);
  const pending = pendingEntry(await prepareKnowledge(knowledge, remapped));
  await records.write(merged, {
    checkRevision: true, pendingKnowledge: pending,
    documentWrites: [...decoded].map(([id, bytes]) => ({ id: remapped.get(id)!, bytes })),
  });
  if (pending) await finishPendingKnowledge();
  return merged;
}

/** Recovery replaces the unreadable current record atomically with all its files.
 * The previous record is archived locally; unrelated attachments are never erased. */
export async function restoreWorkspaceWithFiles(text: unknown): Promise<Workspace> {
  const { imported, decoded, knowledge } = await decodeWorkspaceWithFiles(text);
  assertWorkspaceCapacity(imported);
  const pending = pendingEntry(await prepareKnowledge(knowledge));
  await records.write(imported, { replace: true, archive: 'recovery', pendingKnowledge: pending, documentWrites: [...decoded].map(([id, bytes]) => ({ id, bytes })) });
  if (pending) await finishPendingKnowledge();
  return imported;
}
