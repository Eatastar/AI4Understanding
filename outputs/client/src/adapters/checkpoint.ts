import { bytesToHex } from '@noble/hashes/utils.js';
import { snapshotKnowledge } from './knowledge-backup';
import { captureReadingPositions, includeLinkedOriginals, type ReadingBookmark } from './backup-reading';
import type { DocumentAttachment, Workspace } from '../domain/types';
import { BackupCapacityError, binaryBackupBytes, WORKSPACE_LIMITS } from '../domain/capacity';
import { desktop, type DesktopBridge } from './desktop';
import { exportWorkspace, exportWorkspaceWithFiles, savedDocument, readSavedDocument } from './storage';

export const BACKUP_CHUNK_BYTES = 256 * 1024;

// Embedded files have no trusted link hash. Hash the current IndexedDB
// bytes, even when the document ID and size match a previous checkpoint.
async function embeddedHash(bytes: Uint8Array) {
  if (!(bytes.buffer instanceof ArrayBuffer) || !globalThis.crypto?.subtle) return;
  try {
    const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', view)));
  } catch {
    // Digest support is optional. The normal chunk writer still verifies the file.
    return;
  }
}

export type NewAttachment = { id: string; hash: string; bytes: Uint8Array };
export class KnowledgeCheckpointError extends Error {
  constructor(cause: unknown) {
    super('Wiki 或暂存资料无法读取，未生成完整备份。', { cause });
  }
}
export class MissingLinkedFile extends Error {
  constructor(readonly document: DocumentAttachment) {
    super(`无法读取附件“${document.name}”，未生成不完整备份。`);
  }
}

// The streaming bridge normally discovers links as it visits each attachment.
// Only resolve them up front if treating every file as binary could reject the
// job before its first reference. Include the actual Wiki and bookmark payload.
function exceedsLimit(metadata: string, documents: DocumentAttachment[]) {
  const remaining = WORKSPACE_LIMITS.backupBytes - 64 - documents.reduce((total, doc) => total + binaryBackupBytes(doc), 0);
  return metadata.length > remaining || (metadata.length * 3 > remaining && new Blob([metadata]).size > remaining);
}
/** One attachment read at a time, bounded IPC, no full-file Base64 or full backup
 * string in the renderer. The desktop deduplicates local attachment copies;
 * older bridges retain their complete-JSON fallback. */
export async function writeLocalCheckpoint(workspace: Workspace, options: { compact?: boolean; baseline?: boolean; upgrade?: boolean; newAttachment?: NewAttachment; readingPositions?: ReadingBookmark[] } = {}, bridge: DesktopBridge | undefined = desktop()) {
  if (!bridge) throw new Error('本机备份不可用。');
  const backup = bridge.backups;
  const include = includeLinkedOriginals();
  const exportOptions = {
    compact: options.compact !== false, readingPositions: options.readingPositions ?? captureReadingPositions(workspace),
    knowledge: await snapshotKnowledge(bridge).catch(error => {
      if (options.upgrade) throw new KnowledgeCheckpointError(error);
      throw error;
    }),
  };
  if (!backup.begin || !backup.append || !backup.finish || !backup.abort) {
    if (!include) throw new Error('本机备份不可用。');
    const text = await exportWorkspaceWithFiles(workspace, exportOptions);
    return options.baseline ? backup.baseline(text) : backup.write(text);
  }
  let documents = workspace.conversations.flatMap(item => item.documents || []);
  let metadata = exportWorkspace(workspace, exportOptions);
  if (exceedsLimit(metadata, documents)) {
    const linkedOriginals = [], binaries = [];
    for (const doc of documents) {
      const link = (await savedDocument(doc.id))?.link;
      if (!link || (include && link.token)) { binaries.push(doc); continue; }
      if (!backup.reference || !doc.size || link.size !== doc.size || !/^[a-f0-9]{64}$/.test(link.hash)) throw new MissingLinkedFile(doc);
      linkedOriginals.push({ documentId: doc.id, size: doc.size, hash: link.hash });
    }
    if (linkedOriginals.length) metadata = metadata.slice(0, -1) + ',"linkedOriginals":' + JSON.stringify(linkedOriginals) + '}';
    documents = binaries;
    if (exceedsLimit(metadata, documents)) throw new BackupCapacityError('自动备份超过 350 MB，请检查原件备份设置及资料大小。旧备份已保留。');
    // With no binary stream the existing JSON writer can commit the verified
    // manifest directly. Upgrades still need the version marker from finish.
    if (!documents.length && !options.upgrade) return options.baseline ? backup.baseline(metadata) : backup.write(metadata);
  }
  const id = await backup.begin({ metadata, files: documents.map(item => ({ documentId: item.id, size: item.size })), baseline: options.baseline, upgrade: options.upgrade });
  try {
    for (let index = 0; index < documents.length; index++) {
      const document = documents[index], saved = await savedDocument(document.id);
      if (saved?.link && (!include || !saved.link.token)) {
        // A restored reference with no local grant stays a reference until relinked.
        // Never read or reuse the bytes of an excluded original, even from an older backup.
        if (!backup.reference || saved.link.size !== document.size) throw new MissingLinkedFile(document);
        await backup.reference({ id, index, hash: saved.link.hash });
        continue;
      }
      if (saved?.link && saved.link.size === document.size && await backup.reuse?.({ id, index, hash: saved.link.hash })) continue;
      // First checkpoint can use the verified selection while it is still in memory.
      // In particular a move between opening a file and finishing this write is safe.
      const first = options.newAttachment;
      const bytes = first && first.id === document.id && saved?.link?.hash === first.hash
        ? first.bytes : (await readSavedDocument(saved, bridge)).bytes;
      if (saved?.link && (!bytes || bytes.length !== document.size)) throw new MissingLinkedFile(document);
      if (!bytes || bytes.length !== document.size) throw new Error(`无法读取附件“${document.name}”，未生成不完整备份。`);
      if (!saved?.link && backup.reuse && bytes.length > BACKUP_CHUNK_BYTES) {
        const hash = await embeddedHash(bytes);
        // The host verifies the stored asset before advancing this file's index.
        if (hash && await backup.reuse({ id, index, hash })) continue;
      }
      // IPC clones the entire backing ArrayBuffer of a typed-array view. Each
      // chunk must own a small buffer, rather than view the whole PDF buffer.
      for (let offset = 0; offset < bytes.length; offset += BACKUP_CHUNK_BYTES) await backup.append({ id, index, bytes: bytes.slice(offset, offset + BACKUP_CHUNK_BYTES) });
    }
    return await backup.finish(id);
  } catch (error) { await backup.abort(id).catch(() => {}); throw error; }
}
