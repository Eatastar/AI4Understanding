import { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FileText } from 'lucide-react';
import { desktop } from '../adapters/desktop';
import { savedDocument } from '../adapters/storage';
import { MAX_PDF_BYTES } from '../domain/document-limits';
import { getFigureBase, prepareFigureImage } from '../adapters/figure';
import { annotationMarkdown, documentExport, exportIds, selectedFigures, type ExportScope } from '../domain/annotation-export';
import { CopyMaterialsButton } from './CopyMaterialsButton';
import type { Annotation, DocumentAttachment } from '../domain/types';
import { t } from '../i18n/locale';
import { useLocale } from '../i18n/react';
import { AnnotationSelectionTree, MaterialPickerDialog } from './ChatAnnotations';

interface Props {
  pdfDocument?: PDFDocumentProxy;
  source: DocumentAttachment;
  annotations: Annotation[];
  initialIds: Iterable<string>;
  onlyStarred: boolean;
  onClose: () => void;
  onNotify: (message: string) => void;
}

export function AnnotationExportDialog({pdfDocument, source, annotations, initialIds, onlyStarred, onClose, onNotify}: Props) {
  useLocale();
  const doc = useMemo(() => documentExport(source, annotations), [source, annotations]);
  const [manual, setManual] = useState(() => new Set(initialIds));
  const [scope, setScope] = useState<ExportScope>(manual.size ? 'manual' : onlyStarred ? 'starred' : 'all');
  const [pdf, setPdf] = useState(true), [answers, setAnswers] = useState(true);
  const [includeImages, setIncludeImages] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ids = useMemo(() => exportIds(doc.choices, scope, manual), [doc, scope, manual]);
  const figures = useMemo(() => selectedFigures(doc.choices, ids), [doc, ids]);
  const withImages = includeImages && figures.size > 0;
  const options = { all: t('全部批注'), starred: t('仅重点'), manual: t('手动选择') };
  async function save() {
    const write = desktop()?.exportAnnotations;
    if (controller.current || !ids.size || !write) return;
    controller.current = new AbortController();
    const { signal } = controller.current;
    setBusy(true);
    setError('');
    try {
      const file = pdf ? await savedDocument(source.id) : undefined;
      const missing = '原始 PDF 暂不可用。请重新关联原件，或取消附带 PDF 后重试。';
      if (pdf && (!file || (file.link?.size ?? file.bytes?.byteLength) !== source.size)) {
        setError(missing);
        return;
      }
      const images: Blob[] = [], names = new Map<string, string>();
      const tooLarge = '导出内容过大，请分批导出或取消部分附件。';
      if (withImages) {
        const unavailable = '无法生成所选截图，请重新打开原文或取消附带截图。';
        if (!pdfDocument) { setError(unavailable); return; }
        let bytes = file?.bytes?.byteLength ?? 0;
        try {
          for (const [id, figure] of figures) {
            const base = await getFigureBase(pdfDocument, figure, signal);
            const { blob } = await prepareFigureImage(base, figure, figure.strokes, signal);
            bytes += blob.size;
            if (bytes > MAX_PDF_BYTES + 32 * 1024 * 1024 || images.length >= 10000) { setError(tooLarge); return; }
            images.push(blob);
            const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
            names.set(id, 'figure-' + String(images.length).padStart(3, '0') + '.' + ext);
          }
        } catch { setError(unavailable); return; }
      }
      if (signal.aborted) return;
      const result = await write(doc.stem, annotationMarkdown(doc, ids, answers, names), file, images);
      if ('tooLarge' in result) { setError(tooLarge); return; }
      if ('missing' in result) { setError(missing); return; }
      onClose();
      onNotify(t('批注已保存到「下载」中的 {0}', [result.folder]));
    } catch {
      setError('导出失败，请检查下载目录的写入权限和可用空间。');
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }
  return <MaterialPickerDialog title={t('导出批注')} action={busy ? t('正在导出…') : t('导出')}
    onClose={onClose} onApply={() => void save()} selectedCount={ids.size} disabled={!ids.size} busy={busy}
    secondaryAction={<CopyMaterialsButton className="secondary-button" disabled={busy || !ids.size}
      markdown={() => annotationMarkdown(doc, ids, answers)} />}
    onClear={scope === 'manual' ? () => setManual(new Set()) : undefined} error={error}>
    <div className="annotation-export-options">
      <strong><FileText size={16}/><bdi>{doc.stem}.pdf</bdi></strong>
      <div className="annotation-export-scopes" role="group" aria-label={t('导出范围')}>
        {(Object.keys(options) as ExportScope[]).map(key => <button key={key} type="button"
          data-export-scope={key} aria-pressed={scope === key} onClick={() => {setScope(key);setError('');}}>
          {options[key]}
        </button>)}
      </div>
      <div className="annotation-export-includes">
        <label><input type="checkbox" name="pdf" checked={pdf} onChange={e => { setPdf(e.target.checked); setError(''); }}/>{t('附带原始 PDF')}</label>
        {figures.size > 0 && <label><input type="checkbox" name="figures" checked={includeImages}
          onChange={e => { setIncludeImages(e.target.checked); setError(''); }}/>{t('附带截图与圈画（{0} 张）', [figures.size])}</label>}
        <label><input type="checkbox" checked={answers} onChange={e => setAnswers(e.target.checked)}/>{t('包含 AI 回答')}</label>
      </div>
      <p>{t('导出将把 Markdown 和所选附件保存到「下载」下的新文件夹。')}
        <br/>{t('复制所选文字，可粘贴给外部 AI。不含图片和 PDF。')}</p>
      {!ids.size && scope !== 'manual' && <p role="status">{scope === 'starred' ? t('没有已标记的批注或追问。') : t('还没有已保存的批注，可先在原文中提问或写笔记。')}</p>}
    </div>
    {scope === 'manual' && <AnnotationSelectionTree choices={doc.choices} ids={ids} setIds={setManual} sources={doc.sources}
      sourceLabel={({annotation}) => t('第 {0} 页', [doc.pages.get(annotation.id)]) + ' · ' + annotation.quote}/>}
  </MaterialPickerDialog>;
}
