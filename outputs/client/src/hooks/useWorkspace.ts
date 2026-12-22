import { useCallback, useEffect, useRef, useState } from 'react';
import type { Workspace } from '../domain/types';
import { checkLocalCapacity, importWorkspaceWithFiles, loadWorkspace, rememberLocalReferences, restoreWorkspaceWithFiles, saveWorkspace, saveWorkspaceAndPruneFiles } from '../adapters/storage';
import { PendingKnowledgeRestore, type SavedDocument } from '../adapters/record-store';
import { WorkspaceSession } from '../adapters/workspace-session';
import { desktop } from '../adapters/desktop';
import { permanentlyDelete } from '../domain/trash';
import { BackupCapacityError } from '../domain/capacity';
import type { TrashTarget } from '../domain/trash';
import { deleteChatTurn, deleteChatTurns } from '../domain/workspace';
import { KnowledgeCheckpointError, MissingLinkedFile, writeLocalCheckpoint, type NewAttachment } from '../adapters/checkpoint';
import { captureReadingPositions, includeLinkedOriginals } from '../adapters/backup-reading';

export const AUTOMATIC_BACKUP_INTERVAL_MS = 10 * 60_000;

export function useWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const canRetry = useRef(false);
  const [blockedFile, setBlockedFile] = useState<MissingLinkedFile['document']>();
  const [saveStatus, setSaveStatus] = useState('已保存在本机');
  const current = useRef<Workspace | null>(null);
  const [backupWarning, setBackupWarning] = useState('');
  const [lastBackup, setLastBackup] = useState<number>();
  const session = useRef<WorkspaceSession | null>(null);
  if (!session.current) session.current = new WorkspaceSession({ checkCapacity: checkLocalCapacity, save: value => saveWorkspace(value, { trusted: true }), onChange: value => { current.current = value; setWorkspace(value); }, onStatus: setSaveStatus });
  const backupRevision = useRef(-1);
  const knowledgeRevision = useRef(0);
  const savedKnowledgeRevision = useRef(-1);
  const savedReadingState = useRef('');
  const backupQueue = useRef(Promise.resolve());
  const pendingRestore = useRef(false);
  const holdPendingRestore = useCallback((error: unknown) => {
    if (!(error instanceof PendingKnowledgeRestore)) return false;
    pendingRestore.current = true;
    session.current!.dispose();
    current.current = null;
    canRetry.current = true;
    setLoadError(error.message);
    return true;
  }, []);
  const flush = useCallback(() => pendingRestore.current ? Promise.resolve() : session.current!.flush(), []);
  const checkpoint = useCallback(async (options: { force?: boolean; newAttachment?: NewAttachment } = {}) => {
    if (!desktop() || !current.current) return;
    const result = backupQueue.current.catch(() => {}).then(async () => {
      await flush();
      const revision = session.current!.revision;
      const library = knowledgeRevision.current;
      const readingPositions = captureReadingPositions(current.current!);
      const reading = JSON.stringify([includeLinkedOriginals(), readingPositions]);
      if (!options.force && !options.newAttachment && revision === backupRevision.current && library === savedKnowledgeRevision.current && reading === savedReadingState.current) return;
      const entry = await writeLocalCheckpoint(current.current!, { newAttachment: options.newAttachment, readingPositions });
      savedReadingState.current = reading;
      backupRevision.current = revision;
      savedKnowledgeRevision.current = library;
      setLastBackup(entry.createdAt); setBackupWarning('');
    });
    backupQueue.current = result;
    try { await result; } catch (error) {
      setBackupWarning(error instanceof BackupCapacityError ? error.message : '自动备份未完成，当前记录仍在本机。请在“备份与恢复”中重试或导出备份。');
      throw error;
    }
  }, [flush]);
  // Native hosts disallow reloading the WebView. Repeat the protected open,
  // including pending restores and upgrade checkpoints, only from a failed state.
  const retryOpen = useCallback(() => {
    if (!canRetry.current || current.current) return;
    canRetry.current = false;
    setWorkspace(null);
    setBlockedFile(undefined);
    setLoadError('');
    setAttempt(n => n + 1);
  }, []);
  useEffect(() => {
    let alive = true;
    loadWorkspace(async previous => {
      if (desktop()) await writeLocalCheckpoint(previous, { compact: false, baseline: true, upgrade: true });
    }, async previous => {
      if (await desktop()?.backups.upgradeNeeded?.()) await writeLocalCheckpoint(previous, { upgrade: true });
    }).then(data => {
      if (!alive) return;
      pendingRestore.current = false;
      session.current!.load(data);
    }).catch(error => {
      if (!alive || holdPendingRestore(error)) return;
      canRetry.current = true;
      const cause = error instanceof Error && error.cause ? error.cause : error;
      if (error instanceof KnowledgeCheckpointError || cause instanceof KnowledgeCheckpointError) {
        setLoadError('Wiki 或暂存资料无法读取，未生成完整备份。');
      } else if (cause instanceof MissingLinkedFile) {
        setBlockedFile(cause.document);
        setLoadError('请重新关联原件，以完成启动前备份。');
      } else setLoadError(error instanceof Error && error.message.startsWith('升级前备份') ? error.message : '无法打开本地记录。原记录仍保留在本机，可以从备份恢复，或重启后再试。');
    });
    return () => { alive = false; };
  }, [attempt, holdPendingRestore]);
  useEffect(() => {
    const saveOnHide = () => { void flush().catch(() => {}); };
    const onRelink = () => { knowledgeRevision.current++; };
    const onReferencesOnly = () => { if (current.current) void rememberLocalReferences(current.current); };
    window.addEventListener('learn:backup-references-only', onReferencesOnly);
    window.addEventListener('learn:file-reconnected', onRelink);
    window.addEventListener('pagehide', saveOnHide);
    const interval = setInterval(() => { void checkpoint().catch(() => {}); }, AUTOMATIC_BACKUP_INTERVAL_MS);
    return () => {
      window.removeEventListener('pagehide', saveOnHide);
      window.removeEventListener('learn:backup-references-only', onReferencesOnly);
      window.removeEventListener('learn:file-reconnected', onRelink);
      clearInterval(interval);
      session.current!.dispose();
    };
  }, [flush, checkpoint]);
  const invalidateCheckpoint = useCallback(() => { knowledgeRevision.current++; backupRevision.current = -1; setLastBackup(undefined); }, []);
  const update = useCallback((change: (previous: Workspace) => Workspace) => session.current!.update(change), []);
  const mergeBackup = useCallback((input: unknown) => session.current!.commitPrepared(previous => importWorkspaceWithFiles(input, previous), '正在恢复备份…'), []);
  const commitFileChanges = useCallback((change: (previous: Workspace) => Workspace, file?: SavedDocument) =>
    session.current!.commitPrepared(async previous => {
      const next = change(previous);
      await saveWorkspaceAndPruneFiles(next, previous, file ? [file] : undefined);
      return next;
    }, '正在保存…'), []);
  const purge = useCallback((target: TrashTarget) => session.current!.commit(previous => permanentlyDelete(previous, target), saveWorkspaceAndPruneFiles), []);
  const removeChatTurn = useCallback((conversationId: string, messageId: string) => session.current!.commit(previous => deleteChatTurn(previous, conversationId, messageId), saveWorkspaceAndPruneFiles, '正在删除本轮对话…'), []);
  const removeChatTurns = useCallback((conversationId: string, messageIds: readonly string[]) => session.current!.commit(previous => deleteChatTurns(previous, conversationId, messageIds), saveWorkspaceAndPruneFiles, '正在删除所选对话…'), []);
  const recover = useCallback(async (text: unknown) => {
    const restored = await restoreWorkspaceWithFiles(text);
    canRetry.current = false;
    session.current!.load(restored);
    setLoadError(''); setBlockedFile(undefined); backupRevision.current = -1;
  }, []);
  return { workspace, current, update, saveStatus, loadError, blockedFile, retryOpen, attempt, flush, checkpoint, invalidateCheckpoint, recover, mergeBackup, holdPendingRestore, pendingRestore: pendingRestore.current, purge, removeChatTurn, removeChatTurns, commitFileChanges, backupWarning, lastBackup };
}
