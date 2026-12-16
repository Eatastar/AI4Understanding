import type { KnowledgeDraft, KnowledgeImport, KnowledgeLibrary } from '../domain/knowledge';
import type { WikiRepository } from '../knowledge/wiki-types';

export interface LocalBackup { id: string; createdAt: number; size: number; baseline?: boolean; sharedAttachments?: boolean; linkedOriginals?: boolean }
export interface LocalFileLink { token: string; hash: string; size: number }
export interface DocumentRead { bytes?: Uint8Array; issue?: 'changed' | 'missing' }
export type DictationError = 'silent' | 'unavailable' | 'onlineConfig' | 'onlineBalance' | 'onlineBusy' | 'onlineFailed' | 'onlineTimeout';
export interface DesktopBridge {
  padCaption?: (phase: 'move' | 'down' | 'drag' | 'up' | 'hide', x?: number, y?: number, dx?: number, dy?: number) => void;
  exportAnnotations?: (name: string, markdown: string, pdf?: { link?: LocalFileLink; bytes?: Uint8Array | ArrayBuffer }, images?: Blob[]) =>
    Promise<{ folder: string } | { missing: true } | { tooLarge: true }>;
  localFiles?: {
    bind: (file: File, hash: string) => Promise<string | null>;
    read: (link: LocalFileLink) => Promise<DocumentRead>;
  };
  wiki?: WikiRepository;
  captureEbookSelection?: (rect: { x: number; y: number; width: number; height: number }) => Promise<string>;
  voiceTyping?: (update: (result: {
    state: 'listening' | 'processing' | 'done' | 'cancelled' | DictationError; text?: string;
  }) => void, online?: boolean, choice?: import('./dictation').VoiceChoice) => (action: 'stop' | 'cancel') => void;
  setLocale?: (locale: import('../i18n/locale').Locale) => void;
  setTheme?: (theme: { paper: string; scheme: 'dark' | 'light' }) => void;
  onPrepareClose: (handler: () => Promise<void>, onCancel: () => void) => () => void;
  knowledge?: {
    list: () => Promise<KnowledgeLibrary>;
    save: (draft: KnowledgeDraft) => Promise<KnowledgeLibrary>;
    remove: (id: string) => Promise<KnowledgeLibrary>;
    importCards: (raw: string) => Promise<KnowledgeImport>;
  };
  backups: {
    list: () => Promise<LocalBackup[]>;
    read: (id: string) => Promise<string>;
    write: (text: string) => Promise<LocalBackup>;
    baseline: (text: string) => Promise<LocalBackup>;
    remove?: (id: string) => Promise<{ cleanupPending: boolean }>;
    begin?: (input: { metadata: string; files: { documentId: string; size: number }[]; baseline?: boolean; upgrade?: boolean }) => Promise<string>;
    append?: (input: { id: string; index: number; bytes: Uint8Array }) => Promise<void>;
    reuse?: (input: { id: string; index: number; hash: string }) => Promise<boolean>;
    reference?: (input: { id: string; index: number; hash: string }) => Promise<void>;
    finish?: (id: string) => Promise<LocalBackup>;
    abort?: (id?: string) => Promise<void>;
    upgradeNeeded?: () => Promise<boolean>;
  };
}
declare global { interface Window { learnSomething?: DesktopBridge } }
export const desktop = () => window.learnSomething;
