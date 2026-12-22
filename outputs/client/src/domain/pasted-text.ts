import type { Conversation, DocumentAttachment, Workspace } from './types';
import { createConversation, makeId } from './workspace';
import { createFileProject, createProjectChat } from './projects';
import { isPastedText, MAX_TEXT_CHARACTERS, PASTED_MIME } from './document-limits';
export { isPastedText } from './document-limits';

export function findPastedProject(workspace: Workspace, text: string) {
  for (const project of workspace.conversations) {
    if (!project.isProject || project.deletedAt !== undefined) continue;
    const document = project.documents?.find(d => isPastedText(d) && d.pages.length === 1 && d.pages[0].text === text);
    if (document) return { project, document };
  }
}

export function pastedProject(text: string, name: string, chatTitle: string) {
  if (!text.trim() || text.length > MAX_TEXT_CHARACTERS) throw new RangeError('Invalid pasted text length');
  const bytes = new TextEncoder().encode(text);
  const document: DocumentAttachment = {
    id: makeId(), name, mimeType: PASTED_MIME, size: bytes.byteLength, kind: 'text', createdAt: Date.now(),
    pages: [{ messageId: makeId(), versionId: makeId(), pageNumber: 1, text }],
  };
  const project = createFileProject(document);
  const chat: Conversation = { ...createConversation(chatTitle), projectId: project.id };
  return { project, chat, document, file: { id: document.id, bytes },
    apply: (workspace: Workspace) => createProjectChat({ ...workspace, conversations: [project, ...workspace.conversations] }, project.id, chat) };
}
