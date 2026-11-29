import { desktop, type DesktopBridge } from './desktop';
import type { KnowledgeCard } from '../domain/knowledge';
import type { ReferenceLocator, WikiPage } from '../knowledge/wiki-types';
import { walkWikiDocument } from '../knowledge/wiki-document';

export interface KnowledgeBackup { wiki: WikiPage[]; cards: KnowledgeCard[] }

export async function snapshotKnowledge(bridge: DesktopBridge | undefined = desktop()): Promise<KnowledgeBackup | undefined> {
  if (!bridge) return undefined;
  if (!bridge.wiki || !bridge.knowledge) throw new Error('Wiki 或暂存资料无法读取，未生成完整备份。');
  const { wiki, library } = bridge.wiki.snapshotWithCards ? await bridge.wiki.snapshotWithCards()
    : { wiki: await bridge.wiki.exportHistory(), library: await bridge.knowledge.list() };
  if (library.recovered) throw new Error('暂存资料当前来自回退副本。可单独导出卡片，完整备份尚未生成。');
  return { wiki, cards: library.cards };
}

export async function prepareKnowledge(raw: unknown, remapped = new Map<string,string>()) {
  if (raw === undefined) return;
  const bridge = desktop();
  const input = raw as KnowledgeBackup;
  if (!bridge?.wiki || !bridge.knowledge || !input || !Array.isArray(input.wiki) || !Array.isArray(input.cards))
    throw new Error('请使用桌面版并选择完整的 Wiki 与知识卡片备份。');
  const archive = structuredClone(input);
  const mapped = (id: string) => remapped.get(id) ?? id;
  const remapLocator = (locator?: ReferenceLocator) => {
    if (!locator) return;
    for (const key of ['documentId','conversationId','messageId','versionId','annotationId','subAnnotationId'] as const) {
      const old = locator[key];
      if (old) locator[key] = mapped(old);
    }
  };
  for (const page of archive.wiki) walkWikiDocument(page.body, node => {
    if (node.type !== 'sourceCite' || !node.attrs) return;
    const attrs = node.attrs;
    attrs.sourceId = mapped(attrs.sourceId);
    let parts: unknown;
    try { parts = JSON.parse(attrs.refId); } catch { /* Earlier references can use plain IDs. */ }
    if (Array.isArray(parts)) attrs.refId = JSON.stringify(parts.map((part, i) => i && typeof part === 'string' ? mapped(part) : part));
    remapLocator(attrs.locator as ReferenceLocator | undefined);
  });
  for (const card of archive.cards) {
    remapLocator(card.origin?.locator);
    if (card.source) card.source.docId = mapped(card.source.docId);
    if (card.origin?.chatId) card.origin.chatId = mapped(card.origin.chatId);
    if (card.projectId) card.projectId = mapped(card.projectId);
  }
  await bridge.wiki.importHistory(archive.wiki, JSON.stringify(archive.cards), true);
  return archive;
}
