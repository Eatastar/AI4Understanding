import { snapshotKnowledge } from './knowledge-backup';
import { captureReadingPositions, includeLinkedOriginals, type ReadingBookmark } from './backup-reading';
import type { DocumentAttachment, Workspace } from '../domain/types';
import { desktop, type DesktopBridge } from './desktop';
import { exportWorkspace, exportWorkspaceWithFiles, savedDocument, readSavedDocument } from './storage';

export const BACKUP_CHUNK_BYTES = 256 * 1024;
export type NewAttachment = { id: string; hash: string; bytes: Uint8Array };
export class MissingLinkedFile extends Error {
  constructor(readonly document: DocumentAttachment) {
    super(`无法读取附件“${document.name}”，未生成不完整备份。`);
  }
}
/** One attachment read at a time, bounded IPC, no full-file Base64 or full backup
 * string in the renderer. The desktop deduplicates local attachment copies;
 * older bridges retain their complete-JSON fallback. */
export async function writeLocalCheckpoint(workspace: Workspace, options: { compact?: boolean; baseline?: boolean; upgrade?: boolean; newAttachment?: NewAttachment; readingPositions?: ReadingBookmark[] } = {}, bridge: DesktopBridge | undefined = desktop()) {
  if (!bridge) throw new Error('本机备份不可用。');
  const backup = bridge.backups;
  const include = includeLinkedOriginals();
  const exportOptions = { compact: options.compact !== false, readingPositions: options.readingPositions ?? captureReadingPositions(workspace), knowledge: await snapshotKnowledge(bridge) };
  if (!backup.begin || !backup.append || !backup.finish || !backup.abort) {
    if (!include) throw new Error('本机备份不可用。');
    const text = await exportWorkspaceWithFiles(workspace, exportOptions);
    return options.baseline ? backup.baseline(text) : backup.write(text);
  }
  const documents = workspace.conversations.flatMap(item => item.documents || []);
  const id = await backup.begin({ metadata: exportWorkspace(workspace, exportOptions), files: documents.map(item => ({ documentId: item.id, size: item.size })), baseline: options.baseline, upgrade: options.upgrade });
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
      // IPC clones the entire backing ArrayBuffer of a typed-array view. Each
      // chunk must own a small buffer, rather than view the whole PDF buffer.
      for (let offset = 0; offset < bytes.length; offset += BACKUP_CHUNK_BYTES) await backup.append({ id, index, bytes: bytes.slice(offset, offset + BACKUP_CHUNK_BYTES) });
    }
    return await backup.finish(id);
  } catch (error) { await backup.abort(id).catch(() => {}); throw error; }
}
