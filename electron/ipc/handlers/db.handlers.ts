/**
 * electron/ipc/handlers/db.handlers.ts
 *
 * Handlers IPC para operaciones de base de datos.
 *
 * Capa de acceso mínima para Fase 1:
 *   db:ping            → verificación de salud de la BD
 *   db:getSetting      → leer una preferencia de app_settings
 *   db:setSetting      → escribir una preferencia de app_settings
 *   db:getAllSettings   → leer todas las preferencias
 *
 * Copias de seguridad y estado de guardado (P0-3):
 *   db:listBackups      → copias de {userData}/backups con nº de libros y validez
 *   db:backupNow        → copia manual del estado actual → { file }
 *   db:restoreBackup    → file → restaura (guarda antes «antes-de-restaurar») → RestoreResult
 *   db:openBackupsFolder→ abre la carpeta de copias en el Finder / Explorador
 *   db:getSaveStatus    → { state: 'saved' | 'error', error?, lastSavedAt }
 *   (evento) db:saveStatus → lo emite main cuando cambia el estado de guardado
 */

import { ipcMain, shell } from 'electron';
import { mkdirSync } from 'fs';
import {
  backupsDir,
  createManualBackup,
  getDatabase,
  getSaveStatus,
  listDatabaseBackups,
  persist,
  restoreDatabaseBackup,
} from '../../database/connection';

async function safeAsync<T>(fn: () => Promise<T> | T): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[IPC db]', msg);
    return { error: msg };
  }
}

export function registerDbHandlers(): void {
  /**
   * Ping → verifica que la BD responde correctamente.
   * El renderer puede llamarlo para confirmar que SQLite está activo.
   */
  ipcMain.handle('db:ping', () => {
    try {
      const db = getDatabase();
      const result = db.exec('SELECT sqlite_version() AS version');
      const version = result[0]?.values[0]?.[0] ?? 'desconocida';
      return {
        ok: true,
        message: `SQLite ${version} — conexión activa.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `Error: ${String(err)}`,
      };
    }
  });

  /**
   * getSetting → lee el valor de una clave en app_settings.
   * Retorna null si la clave no existe.
   */
  ipcMain.handle('db:getSetting', (_event, key: string) => {
    const db = getDatabase();
    const result = db.exec(
      'SELECT value FROM app_settings WHERE key = ?',
      [key]
    );
    if (result.length === 0 || result[0].values.length === 0) return null;
    return result[0].values[0][0] as string;
  });

  /**
   * setSetting → inserta o actualiza una clave en app_settings.
   * Persiste automáticamente al disco después de escribir.
   */
  ipcMain.handle('db:setSetting', (_event, key: string, value: string) => {
    const db = getDatabase();
    db.run(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at)
       VALUES (?, ?, datetime('now'))`,
      [key, value]
    );
    persist();
  });

  /**
   * getAllSettings → devuelve todas las preferencias como objeto clave-valor.
   */
  ipcMain.handle('db:getAllSettings', () => {
    const db = getDatabase();
    const result = db.exec('SELECT key, value FROM app_settings ORDER BY key');
    if (result.length === 0) return {};
    const settings: Record<string, string> = {};
    for (const [key, value] of result[0].values) {
      settings[key as string] = value as string;
    }
    return settings;
  });

  // ── Copias de seguridad ──────────────────────────────────────────────────
  ipcMain.handle('db:listBackups', () => safeAsync(() => listDatabaseBackups()));

  ipcMain.handle('db:backupNow', () => safeAsync(() => ({ file: createManualBackup() })));

  ipcMain.handle('db:restoreBackup', (_event, file: string) =>
    safeAsync(() => restoreDatabaseBackup(String(file))),
  );

  ipcMain.handle('db:openBackupsFolder', () => safeAsync(async () => {
    mkdirSync(backupsDir(), { recursive: true });
    const err = await shell.openPath(backupsDir());
    return { ok: !err, error: err || undefined };
  }));

  ipcMain.handle('db:getSaveStatus', () => getSaveStatus());
}
