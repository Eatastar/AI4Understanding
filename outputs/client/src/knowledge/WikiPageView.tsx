import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { useConfirmation } from '../components/ConfirmDialog';
import type { EditorEvents, JSONContent } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { ArrowUpRight, Clock3, MoreHorizontal, PenLine } from 'lucide-react';
import { NativeSelect } from '../components/NativeSelect';
import { loadDocumentContextMode } from '../adapters/document-context';
import { usesRelevantContext } from '../domain/document-context';
import { confirmShortcut, confirmationScope } from '../hooks/confirmation-shortcut';
import { useInlineMathOverflow } from '../hooks/useInlineMathOverflow';
import { getLocale, t } from '../i18n/locale';
import type { Workspace } from '../domain/types';
import type { KnowledgeCard, KnowledgeDraft } from '../domain/knowledge';
import { WikiAiEdit } from './WikiAiEdit';
import { FloatingReferencePanel } from './FloatingReferencePanel';
import { WikiMarkdownImport } from './WikiMarkdownImport';
import { WikiMaterialPicker } from './WikiMaterialPicker';
import { cardReference, citationDisplayNames, starredExchangeIds, hasWikiSource, selectWikiReference } from './legacy-reader-adapter';
import { wikiReferenceKey } from './wiki-related';
import { changesCitations, entryCitations, sourceCitation } from './wiki-document';
import { WIKI_REFERENCE_DRAG, wikiEditorExtensions, WikiCitationSection, WikiNavigation, type FormulaEdit } from './wiki-editor';
import { wikiCitationFooter } from './wiki-citation-footer';
import { pasteWikiMarkdown, restoreClipboardMath } from './wiki-markdown';
import { relationLabels, WikiFormulaForm, WikiLinkForm, WikiToolbar, type EntryLinkInput } from './WikiEditorForms';
import type { ReferenceItem, WikiHandoff, SourceCitation, WikiDraft, WikiLink, WikiPage, WikiRecord, WikiRepository, WikiRevision } from './wiki-types';

type EditorTool = { type: 'link' } | { type: 'formula'; formula: FormulaEdit };

export function wikiError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return t(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, ''));
}

type TaskReference = { item:ReferenceItem; checked:boolean };

function addTaskReferences(previous:TaskReference[], items:readonly ReferenceItem[]) {
  const keys=new Set(previous.map(({item})=>wikiReferenceKey(item)));
  const next=previous.slice();
  for (const item of items) {
    const key=wikiReferenceKey(item);
    if (!keys.has(key)) {
      keys.add(key);
      next.push({item,checked:true});
    }
  }
  return next.length===previous.length ? previous : next;
}

interface Props {
  entry?: WikiRecord;
  onDelete?:(id:string,editedRevision?:()=>number|undefined)=>void;
  onDiscard:()=>void;
  pendingAI: boolean;
  onPendingAI: (pending: boolean) => void;
  incoming?: WikiHandoff; addition?:WikiHandoff; active:boolean; onEditing:(editing:boolean)=>void;
  initialReferences?: WikiHandoff;
  initialInstruction?: string;
  importing?: boolean;
  onTarget: (id:string, references:WikiHandoff, instruction:string) => void;
  blockId?: string;
  records: readonly WikiRecord[];
  workspace: Workspace;
  cards: readonly KnowledgeCard[];
  repository: WikiRepository;
  onSaveCard: (draft: KnowledgeDraft) => Promise<void>;
  flushRef: RefObject<(() => Promise<void>) | null>;
  onStore: (record: WikiRecord) => void;
  onOpenEntry: (id: string, blockId?: string) => void;
  onOpenCitation: (citation: SourceCitation) => void;
}
export function WikiPageView({ entry, importing, incoming: handoff, addition, active, onEditing, onDelete, onDiscard, pendingAI, onPendingAI, initialReferences, initialInstruction, onTarget, blockId, records, workspace, cards, repository, flushRef, onSaveCard, onStore, onOpenEntry, onOpenCitation }: Props) {
  const material = handoff?.materials[0];
  const articleRef = useRef<HTMLElement>(null);
  useInlineMathOverflow(articleRef, '.wiki-prose [data-type="inline-math"]');
  const [page, setPage] = useState(entry?.page);
  const [editing, setEditing] = useState(!entry || !!material);
  const [title, setTitle] = useState(page?.title ?? '');
  const [domains, setDomains] = useState(page?.domains.join(', ') ?? '');
  const [understanding, setUnderstanding] = useState(page?.personalUnderstanding ?? '');
  const [importText, setImportText] = useState<string | undefined>(importing ? '' : undefined);
  const [dirty, setDirty] = useState(false);
  const [confirmAction, confirmation] = useConfirmation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [tool, setTool] = useState<EditorTool | null>(null);
  const [aiOpen,setAiOpen] = useState(handoff?.aiEnabled ?? !!handoff);
  const aiInput = useRef<HTMLTextAreaElement>(null);
  const [history, setHistory] = useState<WikiRevision[] | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [preview, setPreview] = useState<WikiPage>();
  const pageRef = useRef(page);
  const edits = useRef(0), checkpoint = useRef(0);
  const writing = useRef<Promise<void> | null>(null);
  const fields = useRef({ title, domains, understanding });
  fields.current = { title, domains, understanding };
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const [taskReferences,setTaskReferences] = useState<TaskReference[]>(()=>{
    const items=initialReferences?.materials ?? handoff?.selected ?? handoff?.materials ?? [];
    const rows=addTaskReferences([],items.map(item=>selectWikiReference(workspace,item)));
    if (!initialReferences?.selected) return rows;
    const keys=new Set(initialReferences.selected.map(wikiReferenceKey));
    return rows.map(row=>({...row,checked:keys.has(wikiReferenceKey(row.item))}));
  });
  const [picker,setPicker]=useState<SourceCitation[]>();
  const [panelOpen,setPanelOpen]=useState(taskReferences.length > 0),[withBody,setWithBody]=useState(true);
  const reportEditing=useRef(onEditing);reportEditing.current=onEditing;
  useLayoutEffect(()=>{reportEditing.current(editing);return ()=>reportEditing.current(false);},[editing]);
  useLayoutEffect(()=>{
    if (!addition) return;
    const picked=addition.selected ?? addition.materials;
    setTaskReferences(previous=>addTaskReferences(previous,picked.map(item=>selectWikiReference(workspace,item))));
    setPanelOpen(true);
    if (addition.aiEnabled) setAiOpen(true);
  },[addition]);
  const [instruction,setInstruction] = useState(initialInstruction ?? '');
  const references=useMemo(()=>taskReferences.map(({item})=>{
    const card=item.cardId && cards.find(c=>c.id===item.cardId);
    return card ? cardReference(card) : item;
  }),[taskReferences,cards]);
  const selected=useMemo(()=>references.filter((_,i)=>taskReferences[i].checked),[references,taskReferences]);
  const selectedIds=useMemo(()=>new Set(selected.map(item=>item.id)),[selected]);
  const origins=useMemo(()=>[...new Map([...(handoff?.materials ?? []),...references].map(item=>[wikiReferenceKey(item),item])).values()],
    [handoff,references]);
  const documents = useMemo(() => {
    const locators=[...handoff?.materials ?? [],...selected].flatMap(item=>item.locator?.documentId ? [item.locator] : []);
    if (!locators.length) return [];
    const mode=loadDocumentContextMode();
    const owners=workspace.conversations.filter(owner=>owner.deletedAt===undefined);
    return owners.flatMap(owner=>(owner.documents ?? []).filter(file=>locators.some(locator=>
      locator.documentId===file.id && (locator.conversationId ? locator.conversationId===owner.id :
        owners.filter(other=>other.documents?.some(doc=>doc.id===file.id)).length===1)
    )).map(file=>({file,ownerId:owner.id,allowFull:!usesRelevantContext(file,mode)})));
  },[workspace.conversations,handoff,selected]);
  const starred=useMemo(()=>editing && active && panelOpen?starredExchangeIds(workspace):new Set<string>(),[workspace,editing,active,panelOpen]);
  const referencesRef = useRef<readonly ReferenceItem[]>([]);
  const indexed = useMemo(() => new Map(records.map(record => [record.page.id, record])), [records]);
  const markChanged = () => { edits.current++; setDirty(true); };
  const [, refreshCitations] = useReducer(n => n + 1, 0);
  const [extensions] = useState(() => wikiEditorExtensions(formula => {
    if (editingRef.current) setTool({ type: 'formula', formula });
  }));
  const editor = useEditor({
    extensions,
    content: page?.body ?? { type: 'doc', content: [{ type: 'paragraph', attrs: { blockId: crypto.randomUUID() } }] },
    editable: editing,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'wiki-prose', 'aria-label': t('条目正文'),
        'data-placeholder': t('可直接粘贴含公式的 Markdown'), spellcheck: 'false',
      },
      decorations: state => editingRef.current ? null : wikiCitationFooter(state.doc).decorations,
      handlePaste: pasteWikiMarkdown,
      transformPastedHTML: (html, view) => restoreClipboardMath(html, view.dom.ownerDocument),
      handleDrop(view, event) {
        const id = event.dataTransfer?.getData(WIKI_REFERENCE_DRAG);
        if (!id) return false;
        const item = referencesRef.current.find(item => item.id === id);
        const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (item && target && editingRef.current) {
          const node = view.state.schema.nodes.sourceCite.create(sourceCitation(item));
          view.dispatch(view.state.tr.replaceRangeWith(target.pos, target.pos, node).scrollIntoView());
          view.focus();
        }
        event.preventDefault();
        return true;
      },
    },
    onUpdate: ({ transaction }) => {
      markChanged();
      if (changesCitations(transaction)) refreshCitations();
    },
  }, []);
  referencesRef.current = references;
  useLayoutEffect(() => { if (editor?.isEditable !== editing) editor?.setEditable(editing, false); }, [editor, editing]);
  useLayoutEffect(() => {
    const article = articleRef.current;
    if (!editor || !article || !editing || !active || !CSS.supports('content-visibility: auto')) return;
    // Let the browser remember the real heights before it skips offscreen math.
    // ProseMirror scrolls to the caret during dispatch, before mutation observers run.
    let frame = 0;
    const measureBlocks = () => {
      article.removeAttribute('data-math-layout-ready');
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => article.setAttribute('data-math-layout-ready', ''));
      });
    };
    const beforeChange = ({ transaction, nextState }: EditorEvents['beforeTransaction']) => {
      if (transaction.docChanged && (transaction.getMeta('paste') ||
          nextState.doc.childCount !== editor.state.doc.childCount)) measureBlocks();
    };
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (width === entry.contentRect.width) return;
      width = entry.contentRect.width;
      measureBlocks();
    });
    observer.observe(article);
    editor.on('beforeTransaction', beforeChange);
    document.fonts.addEventListener('loadingdone', measureBlocks);
    return () => {
      observer.disconnect();
      editor.off('beforeTransaction', beforeChange);
      document.fonts.removeEventListener('loadingdone', measureBlocks);
      cancelAnimationFrame(frame);
      article.removeAttribute('data-math-layout-ready');
    };
  }, [editor, editing, active]);
  useEffect(() => {
    if (!editor || !blockId) return;
    const frame = requestAnimationFrame(() => {
      editor.state.doc.descendants((node, pos) => {
        if (node.attrs.blockId !== blockId) return;
        const element = editor.view.nodeDOM(pos);
        if (element instanceof HTMLElement) element.scrollIntoView({ block: 'center' });
        return false;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, blockId]);

  const store = (record: WikiRecord) => {
    pageRef.current = record.page;
    setPage(record.page);
    onStore(record);
  };
  const persist = (force = false): Promise<void> => {
    if (writing.current) return writing.current;
    if (!editor || (edits.current === checkpoint.current && (!force || pageRef.current))) return Promise.resolve();
    const version = edits.current;
    const current = pageRef.current;
    const values = fields.current;
    const domains = [...new Set(values.domains.split(/[,，、\n]/u).map(name => name.trim()).filter(Boolean))];
    const draft: WikiDraft = {
      title: values.title.trim() || t('未命名条目'), domains, body: editor.getJSON(),
      ...(values.understanding.trim() ? { personalUnderstanding: values.understanding } : {}),
    };
    setError(''); setSaving(true);
    const done = repository.save({ id: current?.id, expectedRevision: current?.revision ?? 0, draft }).then(record => {
      store(record);
      checkpoint.current = version;
      if (edits.current === version) {
        setTitle(record.page.title);
        setDomains(record.page.domains.join(', '));
        setDirty(false);
      }
    }).catch(failure => { setError(wikiError(failure)); throw failure; }).finally(() => {
      writing.current = null;
      setSaving(false);
    });
    writing.current = done;
    return done;
  };
  const flush = async () => {
    while (writing.current || edits.current !== checkpoint.current) {
      if (!editor && !writing.current) throw new Error('条目编辑器尚未就绪。');
      await persist();
    }
  };
  const flushCurrent = useRef(flush);
  flushCurrent.current = flush;
  useLayoutEffect(() => {
    flushRef.current = () => flushCurrent.current();
    return () => { flushRef.current = null; };
  }, [flushRef]);

  useEffect(() => {
    if (!active || !editing) return;
    const save = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's' ||
          document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      if (!event.repeat) void flushCurrent.current().catch(() => { /* persist displays the error */ });
    };
    document.addEventListener('keydown', save);
    return () => document.removeEventListener('keydown', save);
  }, [active, editing]);
  const discard = async () => {
    if ((dirty || pendingAI || instruction.trim()) && !await confirmAction({
      title: t('放弃新条目？'), action: t('放弃新建'), discard: true,
      children: t('未保存的正文、编辑指令和草稿将丢失。'),
    })) return;
    onDiscard();
  };
  const read = async () => {
    if (pendingAI && !await confirmAction({
      title: t('结束编辑？'), action: t('结束编辑'), discard: true,
      children: t('未确认的 AI 草稿将被丢弃。'),
    })) return;
    try { await persist(true); await flush(); setEditing(false); setAiOpen(false); setTool(null); setPicker(undefined); }
    catch { /* Keep the editor open with its save error. */ }
  };
  const chooseHistory = async () => {
    if (!page) return;
    if (history) { setHistory(null); return; }
    setHistoryBusy(true); setError('');
    try { setHistory(await repository.history(page.id)); }
    catch (failure) { setError(wikiError(failure)); }
    finally { setHistoryBusy(false); }
  };
  const readVersion = async (revision: number) => {
    if (!page || !editor) return;
    setHistoryBusy(true); setError('');
    try {
      const historical = await repository.revision({ id: page.id, revision });
      editor.commands.setContent(historical.body, { emitUpdate: false });
      setPreview(historical);
    } catch (failure) { setError(wikiError(failure)); }
    finally { setHistoryBusy(false); }
  };
  const exitPreview = () => {
    if (page && editor) editor.commands.setContent(page.body, { emitUpdate: false });
    setPreview(undefined);
  };
  const restore = async () => {
    if (!page || !preview || !editor) return;
    setHistoryBusy(true); setError('');
    try {
      const record = await repository.restore({ id: page.id, revision: preview.revision, expectedRevision: page.revision });
      editor.commands.setContent(record.page.body, { emitUpdate: false });
      store(record);
      setTitle(record.page.title); setDomains(record.page.domains.join(', ')); setUnderstanding(record.page.personalUnderstanding ?? '');
      setPreview(undefined); setHistory(null);
    } catch (failure) { setError(wikiError(failure)); }
    finally { setHistoryBusy(false); }
  };

  const insertFormula = (formula: FormulaEdit) => {
    if (!editor) return;
    const chain = editor.chain().focus();
    const { kind, latex, pos } = formula;
    const applied = kind === 'inline'
      ? (pos === undefined ? chain.insertInlineMath({ latex }) : chain.updateInlineMath({ latex, pos })).run()
      : (pos === undefined ? chain.insertBlockMath({ latex }) : chain.updateBlockMath({ latex, pos })).run();
    if (applied) setTool(null);
  };
  const insertInline = (node: JSONContent) => {
    if (!editor) return false;
    const end = editor.state.selection.$to;
    const position = end.parent.inlineContent ? end.pos : Selection.findFrom(end, 1, true)?.from;
    return editor.chain().focus().insertContentAt(position ?? end.pos,
      position === undefined ? { type: 'paragraph', content: [node] } : node).run();
  };
  const insertLink = (input: EntryLinkInput) => {
    if (insertInline({ type: 'wikiLink', attrs: { ...input, blockId: crypto.randomUUID() } })) setTool(null);
  };
  const insertCitation = (item: ReferenceItem) => {
    insertInline({ type: 'sourceCite', attrs: { ...sourceCitation(item) } });
  };
  const shown = preview ?? page;
  const footer = !editing && editor ? wikiCitationFooter(editor.state.doc) : undefined;
  const citationDoc = editor?.state.doc;
  const citationNames = useMemo(() => citationDoc && citationDisplayNames(workspace, entryCitations(citationDoc)), [workspace, citationDoc]);
  const outgoing = page ? indexed.get(page.id)?.links ?? [] : [];
  const incoming = useMemo(() => page ? records.flatMap(record => record.links.filter(link => link.toPageId === page.id && link.status === 'accepted')) : [], [page, records]);
  const links = (items: readonly WikiLink[], backlinks: boolean) => items.map(link => {
    const targetId = backlinks ? link.fromPageId : link.toPageId;
    const target = indexed.get(targetId)?.page;
    if (!target) return null;
    return <li key={link.id}><button type="button" className="wiki-text-link"
      onClick={() => onOpenEntry(targetId, backlinks ? link.fromBlockId : link.toBlockId)}>{target.title}<ArrowUpRight size={13} /></button>
      <small>{t(relationLabels[link.relation])}</small></li>;
  });
  return <section ref={articleRef} className="wiki-article wiki-column" data-editing={editing || undefined} {...confirmationScope} aria-label={t('知识库条目')}>
    {confirmation}
    <div className="wiki-page-actions">
      {!page && editing && <button type="button" className="wiki-action" disabled={saving} onClick={discard}>{t('取消新建')}</button>}
      {editing ? <>
        <span role="status" className="wiki-muted">{t(saving ? '正在保存…' : dirty ? '有未保存的修改' : page ? '已保存' : '编辑模式')}</span>
        {handoff && records.some(r=>r.page.id!==page?.id) && <NativeSelect aria-label={t('补充已有条目')} value="" disabled={saving}
          onChange={event=>{
            const id=event.target.value;
            if (id) onTarget(id,{materials:references,selected,aiEnabled:aiOpen},instruction);
          }}>
          <option value="">{t('补充已有条目')}</option>
          {records.filter(r=>r.page.id!==page?.id).map(r=><option key={r.page.id} value={r.page.id}>{r.page.title}</option>)}
        </NativeSelect>}
        <button type="button" className="wiki-action" disabled={saving || !page && !dirty} onClick={() => void read()}>{t('阅读模式')}</button>
        <button type="button" className="wiki-action wiki-action-primary" {...confirmShortcut} disabled={!editor || saving || !dirty}
          aria-keyshortcuts="Control+S Meta+S" onClick={() => void flush().catch(() => {})}>{t('保存条目')}</button>
      </> : <>
        {preview ? <button type="button" className="wiki-action" onClick={exitPreview} disabled={historyBusy}>{t('返回当前版本')}</button>
          : <button type="button" className="wiki-action" aria-expanded={history !== null} disabled={historyBusy || !page} onClick={() => void chooseHistory()}><Clock3 size={15} />{t('版本记录')}</button>}
        {preview ? <button type="button" className="wiki-action wiki-action-primary" {...confirmShortcut} disabled={historyBusy} onClick={() => void restore()}>{t('恢复此版本')}</button>
          : <button type="button" className="wiki-action wiki-action-primary" disabled={!editor} onClick={() => { setEditing(true); setHistory(null); }}><PenLine size={15} />{t('编辑模式')}</button>}
      </>}
      {page && onDelete && <details className="wiki-entry-menu"><summary className="wiki-action" aria-label={t('条目菜单')}><MoreHorizontal size={18}/></summary>
        <button type="button" className="wiki-action" disabled={saving} onClick={event=>{
          event.currentTarget.closest('details')?.removeAttribute('open');
          onDelete(page.id,()=>pageRef.current?.revision);
        }}>{t('删除条目')}</button></details>}
    </div>
    {error && <p className="wiki-error" role="alert">{error}</p>}
    {preview && <p className="wiki-muted" role="status">{t('正在查看第 {0} 版', [preview.revision])}</p>}
    {history && !preview && <div className="wiki-history">
      {history.map(item => <div key={item.revision}><span>{t('第 {0} 版', [item.revision])} · <time>{new Date(item.updatedAt).toLocaleString(getLocale(), { hour12: false })}</time></span>
        {item.revision === page?.revision ? <small>{t('当前版本')}</small>
          : <button type="button" className="wiki-action" disabled={historyBusy} onClick={() => void readVersion(item.revision)}>{t('查看版本')}</button>}</div>)}
    </div>}
    {editing ? <div className="wiki-page-heading">
      <input aria-label={t('条目标题')} placeholder={t('未命名条目')} className="wiki-title-input" value={title} maxLength={240}
        onChange={event => { setTitle(event.target.value); markChanged(); }} />
      <label className="wiki-field wiki-domain-field"><span>{t('领域')}</span>
        <input aria-label={t('领域')} placeholder={t('用逗号分隔领域')} value={domains} maxLength={2591}
          onChange={event => { setDomains(event.target.value); markChanged(); }} />
      </label>
    </div> : <header className="wiki-page-heading"><h1>{shown?.title}</h1>
      {!!shown?.domains.length && <div className="wiki-domain-labels">{shown.domains.map(domain => <span key={domain}>{domain}</span>)}</div>}
    </header>}
    {editing && active && editor && importText !== undefined && <WikiMarkdownImport editor={editor}
      newEntry={!page && !title && editor.isEmpty} initialText={importText}
      onCancel={() => {
        setImportText(undefined);
        if (importing && !page && !dirty) onDiscard();
        else editor.view.focus();
      }} onImport={suggestion => {
        if (suggestion) setTitle(suggestion);
        setImportText(undefined);
        requestAnimationFrame(() => { if (!editor.isDestroyed) editor.view.focus(); });
      }}/>}
    {editing && editor && <WikiToolbar editor={editor} onImport={() => setImportText('')} panelOpen={panelOpen} onReferences={()=>setPanelOpen(value=>!value)} onAI={()=>{
      setAiOpen(true);
      requestAnimationFrame(()=>aiInput.current?.focus());
    }} onLink={() => setTool({ type: 'link' })}
      onFormula={kind => setTool({ type: 'formula', formula: { kind, latex: '' } })} />}
    {editing && tool?.type === 'formula' && <WikiFormulaForm key={tool.formula.kind + ':' + tool.formula.pos} formula={tool.formula} onCancel={() => setTool(null)} onApply={insertFormula} />}
    {editing && tool?.type === 'link' && <WikiLinkForm records={records} currentId={page?.id} onCancel={() => setTool(null)} onApply={insertLink} />}
    <WikiNavigation.Provider value={{
      records: indexed, openEntry: onOpenEntry, openCitation: onOpenCitation, citationNames,
      hasSource: citation => hasWikiSource(workspace, cards, citation),
    }}>
      <EditorContent editor={editor} className="wiki-editor-content" />
      {!!footer?.citations.length && <WikiCitationSection key={shown?.revision} citations={footer.citations} />}
    </WikiNavigation.Provider>
    {editing && editor && aiOpen && <WikiAiEdit editor={editor} inputRef={aiInput} references={selected} documents={documents}
      instruction={instruction} withBody={withBody} onBody={setWithBody} onInstruction={setInstruction} onPending={onPendingAI}
      onInclude={item=>setTaskReferences(previous=>addTaskReferences(previous,[item]).map(row=>
        wikiReferenceKey(row.item)===wikiReferenceKey(item) ? {...row,checked:true} : row))}
      onClose={()=>setAiOpen(false)} />}
    <details className="wiki-article-section" open={editing || undefined}>
      <summary>{t('我的理解')}</summary>
      {editing ? <textarea className="wiki-understanding" rows={4} aria-label={t('我的理解')} placeholder={t('写下你的批注…')}
        value={understanding} onChange={event => { setUnderstanding(event.target.value); markChanged(); }} />
        : <p className="wiki-understanding-text">{shown?.personalUnderstanding || t('还没有写下个人理解。')}</p>}
    </details>
    <details className="wiki-article-section">
      <summary>{t('知识联系 / 反向引用')}</summary>
      {outgoing.length > 0 && <><h3>{t('知识联系')}</h3><ul>{links(outgoing, false)}</ul></>}
      {incoming.length > 0 && <><h3>{t('反向引用')}</h3><ul>{links(incoming, true)}</ul></>}
      {!outgoing.length && !incoming.length && <p className="wiki-muted">{t('还没有条目链接。')}</p>}
    </details>
    {editing && active && panelOpen && <FloatingReferencePanel starred={starred} items={references} aiSources={selectedIds}
      onClose={()=>setPanelOpen(false)} onAdd={()=>editor && setPicker(entryCitations(editor.state.doc))}
      toggleAI={item=>setTaskReferences(rows=>rows.map(row=>row.item.id===item.id?{...row,checked:!row.checked}:row))}
      onRemove={item=>setTaskReferences(rows=>rows.filter(row=>row.item.id!==item.id))}
      onInsert={insertCitation} onImport={setImportText} hasSource={item=>hasWikiSource(workspace,cards,sourceCitation(item))}
      onOpen={item=>onOpenCitation(sourceCitation(item))} />}
    {editing && active && picker && <WikiMaterialPicker workspace={workspace} cards={cards} records={records} origins={origins}
      entryCites={picker} onSaveCard={onSaveCard} onClose={()=>setPicker(undefined)} onConfirm={async items=>{
        setTaskReferences(previous=>addTaskReferences(previous,items));
        setPicker(undefined);
      }}/>}
  </section>;
}
