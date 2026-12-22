import type { JSONContent } from '@tiptap/core';

export interface WikiPage {
  id: string;
  title: string;
  domains: string[];
  body: JSONContent;
  personalUnderstanding?: string;
  revision: number;
  deletedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export const wikiRelations = ['related', 'depends_on', 'explains', 'extends'] as const;
export type WikiRelation = typeof wikiRelations[number];
export interface WikiLink {
  id: string;
  fromPageId: string;
  fromBlockId?: string;
  toPageId: string;
  toBlockId?: string;
  relation: WikiRelation;
  source: 'user' | 'ai_proposed';
  status: 'accepted' | 'proposed' | 'rejected';
}

export const referenceKinds = ['pdf_excerpt', 'annotation', 'ai_inquiry', 'web_summary'] as const;
export type ReferenceKind = typeof referenceKinds[number];
export interface ReferenceLocator {
  documentId?: string;
  conversationId?: string;
  messageId?: string;
  versionId?: string;
  annotationId?: string;
  subAnnotationId?: string;
  answerRevisionId?: string;
  page?: number;
  bbox?: [number, number, number, number];
  start?: number;
  quote?: string;
  url?: string;
}

export type ReferenceScope = 'related' | 'staged' | 'entry' | 'all';

export interface ReferenceItem {
  cardId?: string;
  id: string;
  kind: ReferenceKind;
  title: string;
  content: string;
  exchange?: { ancestors: string[]; text: string; path?:{node:string;parent:string;parentHash?:string;revision?:string;turn?:number;priorRevision?:string}[] };
  sourceId: string;
  sourceTitle: string;
  locator?: ReferenceLocator;
  linkedPageIds: string[];
  createdAt: number;
}

export interface WikiHandoff {
  separate?: boolean;
  materials: ReferenceItem[];
  selected?: ReferenceItem[];
  aiEnabled?: boolean;
}
export interface SourceCitation {
  snapshot?: string;
  refId: string;
  label: string;
  sourceId: string;
  locator: ReferenceLocator;
}

export interface WikiRecord { page: WikiPage; links: WikiLink[] }
export type WikiDraft = Pick<WikiPage, 'title' | 'domains' | 'body' | 'personalUnderstanding'>;
export type WikiRevision = Pick<WikiPage, 'revision' | 'updatedAt'>;
export interface WikiRevisionKey { id: string; revision: number }
export interface WikiSaveRequest { id?: string; expectedRevision: number; draft: WikiDraft }

export interface TrashedWiki { id:string; title:string; deletedAt:number }
export type WikiTrashKey = Pick<TrashedWiki,'id'|'deletedAt'>;

export interface WikiRepository {
  listTrash: () => Promise<TrashedWiki[]>;
  trash: (key:{id:string;expectedRevision:number}) => Promise<void>;
  recoverTrash: (key:WikiTrashKey) => Promise<void>;
  purgeTrash: (keys:WikiTrashKey[]) => Promise<void>;
  snapshotWithCards?: () => Promise<{ wiki: WikiPage[]; library: import('../domain/knowledge').KnowledgeLibrary }>;
  exportHistory: () => Promise<WikiPage[]>;
  importHistory: (pages: WikiPage[], cards?: string, validateOnly?: boolean) => Promise<number>;
  list: {
    (): Promise<WikiRecord[]>;
    (options: { allowPartial: true }): Promise<WikiRecord[] | { records: WikiRecord[]; unavailable: WikiRevisionKey[] }>;
  };
  save: (request: WikiSaveRequest) => Promise<WikiRecord>;
  history: (id: string) => Promise<WikiRevision[]>;
  revision: (key: WikiRevisionKey) => Promise<WikiPage>;
  restore: (request: WikiRevisionKey & { expectedRevision: number }) => Promise<WikiRecord>;
}
