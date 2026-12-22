import { isEbookKind, type Workspace, type DocumentAttachment } from '../domain/types';
import { ebookPosition, type EbookPosition } from '../domain/ebook';
import { readerPosition, type ReaderPosition } from '../domain/reader';
import { hasReaderPosition, loadReaderPosition, saveReaderPosition } from './reader';
import { hasEbookPosition, loadEbookPosition, saveEbookPosition } from './ebook-preferences';

// A device preference. Never take it from the document or an imported backup.
const originalsKey = 'ai4u.backups.include-linked-originals.v1';
export function includeLinkedOriginals() {
  return typeof localStorage === 'undefined' || localStorage.getItem(originalsKey) !== 'false';
}
export function setIncludeLinkedOriginals(value: boolean) {
  localStorage.setItem(originalsKey, String(value));
  if (!value && typeof window !== 'undefined') window.dispatchEvent?.(new Event('learn:backup-references-only'));
}

export type ReadingBookmark = { documentId: string; position: ReaderPosition | EbookPosition };
export function captureReadingPositions(workspace: Workspace): ReadingBookmark[] {
  const result: ReadingBookmark[] = [];
  if (typeof localStorage === 'undefined') return result;
  for (const conversation of workspace.conversations) for (const doc of conversation.documents ?? []) {
    if (isEbookKind(doc.kind)) {
      if (hasEbookPosition(doc.id)) result.push({ documentId: doc.id, position: loadEbookPosition(doc.id, doc.pages.length) });
    } else if (hasReaderPosition(doc.id)) {
      result.push({ documentId: doc.id, position: loadReaderPosition(doc.id, doc.pages.length, doc.kind) });
    }
  }
  return result;
}

// Only restore positions for documents contained in this backup. Normalize the
// coordinates before resolving the new IDs assigned by a merge.
export function decodeReadingPositions(input: unknown, documents: Map<string, DocumentAttachment>): ReadingBookmark[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > documents.size) throw new Error('备份中的阅读进度无效。');
  const seen = new Set<string>();
  return input.map(row => {
    const doc = documents.get(row?.documentId);
    if (!doc || seen.has(doc.id) || !row.position || typeof row.position !== 'object') throw new Error('备份中的阅读进度无效。');
    seen.add(doc.id);
    const position = isEbookKind(doc.kind) ? ebookPosition(row.position, doc.pages.length)
      : readerPosition(row.position, doc.pages.length, doc.kind);
    return { documentId: doc.id, position };
  });
}

export function restoreReadingPositions(bookmarks: ReadingBookmark[]) {
  for (const { documentId, position } of bookmarks) {
    const ok = 'chapter' in position ? saveEbookPosition(documentId, position) : saveReaderPosition(documentId, position);
    if (!ok) throw new Error('阅读进度未能写入本机。');
  }
}
