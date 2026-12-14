import { t } from '../i18n/locale';
import { annotationReferenceBranches, annotationReferenceChoices, choiceContent } from './chat-references';
import type { AnnotationChoice, AnnotationReferenceBranch } from './chat-references';
import { revisionOf, unknownRevision } from './answer-revisions';
import type { Annotation, DocumentAttachment } from './types';
import { documentNotes } from './reader-navigation';

export type ExportScope = 'all' | 'starred' | 'manual';

export function annotationFileStem(filename: string) {
  const leaf = filename.split(/[\\/]/).pop()!.replace(/\.pdf$/i, '');
  const safe = Array.from(leaf.replace(/[\u0000-\u001f\u007f-\u009f<>:"|?*\u202a-\u202e\u2066-\u2069]/gu, '_')
    .trim().replace(/^\.+/, '')).slice(0, 76);
  const encoder = new TextEncoder();
  while (encoder.encode(safe.join('')).length > 160) safe.pop();
  const stem = safe.join('').replace(/[. ]+$/, '') || 'Document';
  return /^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)(?:\.|$)/i.test(stem) ? '_' + stem : stem;
}

export function documentExport(source: DocumentAttachment, annotations: Annotation[]) {
  const notes = documentNotes(source, annotations).filter(({annotation:a}) =>
    !a.figure || a.figure.documentId === source.id);
  const pages = new Map(notes.map(n => [n.annotation.id, n.pageNumber]));
  const choices = annotationReferenceChoices(notes.map(n => n.annotation))
    .filter(row => !row.turn?.removed && !(row.revision && !row.child && !row.turn && row.annotation.qaRemoved));
  const sources = [{ documents: [source], messages: [] }];
  return { choices, sources, pages, stem: annotationFileStem(source.name) };
}

const starred = (row: AnnotationChoice) => !row.revision && !!(row.turn ?? row.child ?? row.annotation).starred;

// Previously replaced answers can be selected explicitly. A star belongs to
// the live exchange and must never pull every previous revision into an export.
export function exportIds(choices: AnnotationChoice[], scope: ExportScope, manual: ReadonlySet<string>) {
  return new Set(choices.filter(row => !row.unavailable && (scope === 'manual'
    ? manual.has(row.id) : !row.revision && (scope === 'all' || starred(row)))).map(row => row.id));
}

function quote(text: string) {
  return text.trim().split(/\r\n?|\n/).map(line => '> ' + line).join('\n');
}

function sourceQuote(root: Annotation) {
  if (!root.figure) return quote(root.quote);
  const {x,y,width,height} = root.figure.rect;
  const percent = (n: number) => +(n * 100).toFixed(2) + '%';
  return quote(t('图表区域（从左上角起）') + ' · x ' + percent(x) + ' · y ' + percent(y)
    + ' · ' + percent(width) + ' × ' + percent(height));
}

export function selectedFigures(choices: AnnotationChoice[], ids: ReadonlySet<string>) {
  const figures = new Map<string, NonNullable<Annotation['figure']>>();
  for (const row of choices) {
    const { annotation } = row;
    if (ids.has(row.id) && !row.unavailable && annotation.figure) figures.set(annotation.id, annotation.figure);
  }
  return figures;
}

// Serialize only the displayed document selection and the allowed exchange
// fields. Never serialize a conversation, model request, raw anchor or file link.
export function annotationMarkdown(doc: ReturnType<typeof documentExport>, ids: ReadonlySet<string>, includeAI: boolean,
  images?: ReadonlyMap<string, string>) {
  const lines = ['# ' + doc.stem + ' · ' + t('批注')];
  const roots = annotationReferenceBranches(doc.choices, doc.sources);
  const groups = new Map<string, number>();
  let written = 0;
  type Entry = { row: AnnotationReferenceBranch; path: string; parent?: AnnotationReferenceBranch };
  for (const root of roots) {
    const stack: Entry[] = [{row: root, path: ''}];
    while (stack.length) {
      const {row, path, parent} = stack.pop()!;
      const { annotation, child, turn } = row;
      for (let i = row.children.length - 1; i >= 0; i--) {
        stack.push({row:row.children[i], path:path + '.' + (i + 1), parent:row});
      }
      if (row.unavailable || !ids.has(row.id)) continue;
      if (!groups.has(annotation.id)) {
        const index = groups.size + 1;
        groups.set(annotation.id, index);
        lines.push('## ' + t('第 {0} 页', [doc.pages.get(annotation.id)]) + ' · ' + t('批注') + ' ' + index,
          '**' + t('原文') + '**', sourceQuote(annotation));
        const image = images?.get(annotation.id);
        if (image && annotation.figure) lines.push('![' + t('当前截图与圈画') + '](' + image + ')');
      }
      const value = choiceContent(row);
      const labels = [String(groups.get(annotation.id)) + path];
      if (row.revision) labels.push(t('历史版本'));
      if (child && !turn) labels.push(t('子批注'));
      let historical = !!parent?.revision;
      if (turn) {
        const history = (child ?? annotation).followUps ?? [];
        const previous = turn.priorTurn && history[turn.priorTurn - 1];
        labels.push(t('我的追问') + ' ' + (history.findIndex(item => item.id === turn.id) + 1));
        if (previous && turn.priorRevision && revisionOf(previous) !== turn.priorRevision) historical = true;
      } else labels.push(value.kind === 'note' ? t('我的笔记') : t('我的提问'));
      if (turn?.parentRevisionId === unknownRevision) labels.push(t('上级版本未知'));
      else if (historical) labels.push(t('基于历史版本'));
      if (parent && !ids.has(parent.id) && !row.revision) labels.push(t('上级未导出'));
      lines.push('### ' + labels.join(' · ') + (starred(row) ? ' ★' : ''));
      // A sub-selection can itself be part of an AI response. Do not leak
      // that extract when answers or the corresponding parent are excluded.
      if (child && !turn && parent && ids.has(parent.id) && (includeAI || choiceContent(parent).kind === 'note')) {
        lines.push('**' + t('上级选段') + '**', quote(child.quotedText));
      }
      if (value.kind === 'note') lines.push(value.answer);
      else {
        lines.push(value.question);
        if (includeAI && value.answer) lines.push('**' + t('AI 回答') + '**', quote(value.answer));
      }
      written++;
    }
  }
  if (!written || written !== ids.size) throw new Error('Invalid annotation selection');
  return lines.join('\n\n') + '\n';
}
