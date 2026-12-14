import { createContext } from 'react';
import type { Dispatch } from 'react';
import type { AnnotationWindowAction, ChildAnnotationWindow } from '../domain/companion-view';
import type { AnnotationAnchors } from './annotation-anchors';
import type { SubAnnotationStreams } from '../domain/sub-annotation-streams';
import type { SubAnnotationDraft, SubAnnotationEdit } from '../domain/sub-annotations';
import type { ReaderReport } from '../domain/reader-report';
import type { Annotation, SubAnnotation } from '../domain/types';
import type { OpenReaderPdf } from '../adapters/pdf-excerpt';

export type AnnotationQuestion =
  | { childId: string; question: string; draft?: SubAnnotationDraft }
  | { childId?: string; question: string; followUp: true; retryId?: string; replace?: boolean };

export interface AnnotationSourceFocus { ownerId:string; turnId?:string; revision?:string; answerRevisionId?:string }

interface AnnotationActionsValue {
  followUpDrafts?: Map<string, string>;
  sourceTurn?: AnnotationSourceFocus;
  clearSourceTurn: () => void;
  toggleStar?:(a:Annotation,childId?:string,turnId?:string)=>void;
  setStars?:(a:Annotation,childId:string | undefined,descendants:boolean,starred:boolean)=>void;
  stageSelection?: (ownerId: string, messageId: string, versionId: string, selection: {quote:string; start?:number}, annotation?: Annotation, childId?: string) => void;
  batchToWiki?: (file: import('../domain/types').DocumentAttachment, selections: import('../knowledge/annotation-materials').ExchangeSelection[]) => void;
  toWiki?: (ownerId: string, messageId: string, versionId: string, selection?: {quote:string; start?:number}, annotation?: Annotation, childId?: string, turnId?: string) => void;
  readerPdf?: OpenReaderPdf | null;
  openSource?:(a:Annotation,r:ReaderReport,id:string)=>void;
  feedback?:(a:Annotation,id:string,feedback:SubAnnotation['feedback'])=>void;
  lastOpenedSlot: (groupId: string) => string | undefined;
  addSlot: (annotation: Annotation) => void;
  editChild: (annotation: Annotation, id: string, patch: SubAnnotationEdit) => boolean;
  saveChildNote: (annotation: Annotation, id: string, draft: SubAnnotationDraft, note: string) => boolean;
  askInAnnotation: (annotation: Annotation, input: AnnotationQuestion) => boolean;
  removeExchange: (annotation: Annotation, childId?: string, turnId?: string) => void;
  deleteChild: (annotation: Annotation, id: string) => void;
  anchors: AnnotationAnchors;
  childWindows: ReadonlyMap<string, readonly ChildAnnotationWindow[]>;
  windowOrder: ReadonlyMap<string, number>;
  dispatchWindow: Dispatch<AnnotationWindowAction>;
  hoveredChild: { id: string; ownerId: string } | null;
  setHoveredChild: (id: string, ownerId: string, hovered: boolean) => void;
  streams: SubAnnotationStreams;
}

export const AnnotationActions = createContext<AnnotationActionsValue | null>(null);
