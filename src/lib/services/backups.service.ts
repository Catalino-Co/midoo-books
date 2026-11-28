/**
 * backups.service.ts — copias de seguridad de la base de datos y estado de guardado.
 *
 * Solo existe en la app de escritorio (Electron). En modo web estas funciones
 * devuelven «no disponible» y la UI las oculta.
 */

export type BackupItem = DbBackupItem;
export type RestoreResult = DbRestoreResult;
export type SaveStatus = DbSaveStatus;

function api() {
  return typeof window !== 'undefined' ? window.electronAPI?.db : undefined;
}

function unwrap<T>(r: T | { error: string }): T {
  if (r && typeof r === 'object' && 'error' in (r as object) && typeof (r as { error: unknown }).error === 'string') {
    throw new Error((r as { error: string }).error);
  }
  return r as T;
}

export function backupsAvailable(): boolean {
  return typeof api()?.listBackups === 'function';
}

export async function listBackups(): Promise<BackupItem[]> {
  const a = api();
  if (!a?.listBackups) return [];
  return unwrap(await a.listBackups());
}

export async function backupNow(): Promise<string> {
  const a = api();
  if (!a?.backupNow) throw new Error('Las copias de seguridad solo están en la app de escritorio.');
  return unwrap(await a.backupNow()).file;
}

export async function restoreBackup(file: string): Promise<RestoreResult> {
  const a = api();
  if (!a?.restoreBackup) throw new Error('Las copias de seguridad solo están en la app de escritorio.');
  return unwrap(await a.restoreBackup(file));
}

export async function openBackupsFolder(): Promise<void> {
  await api()?.openBackupsFolder?.();
}

/** Se suscribe a los cambios del estado de guardado. Devuelve la función para anularla. */
export function subscribeSaveStatus(cb: (s: SaveStatus) => void): () => void {
  const a = api();
  if (!a?.onSaveStatus) return () => {};
  void a.getSaveStatus?.().then(cb).catch(() => {});
  return a.onSaveStatus(cb);
}

export function backupKindLabel(kind: BackupItem['kind']): string {
  switch (kind) {
    case 'diaria':             return 'Automática del día';
    case 'manual':             return 'Manual';
    case 'antes-de-migrar':    return 'Antes de actualizar la app';
    case 'antes-de-restaurar': return 'Antes de restaurar otra copia';
    case 'antes-de-borrar':    return 'Antes de eliminar un libro';
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatBackupDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });
}
