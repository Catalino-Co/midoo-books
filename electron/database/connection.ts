/**
 * electron/database/connection.ts
 *
 * Conexión a la base de datos SQLite (sql.js) y su ciclo de vida en disco.
 *
 * sql.js mantiene la BD en memoria; persist() la vuelca al archivo
 * {userData}/midoo-books.db. Garantías (P0-3):
 *
 *   - Escritura atómica (db-files.ts): temporal + fsync + rename. Un corte a mitad
 *     deja el archivo anterior intacto.
 *   - persist() agrupa escrituras (≈ 250 ms) y flushDatabase() escribe ya. Si una
 *     escritura falla se reintenta cada 2 s y se avisa a la UI (onSaveStatus).
 *   - Claves foráneas activas (PRAGMA foreign_keys = ON): borrar un libro borra en
 *     cascada sus secciones, bloques, maqueta y assets. OJO: Database.export() de
 *     sql.js cierra y reabre la BD y los PRAGMA vuelven a su valor por defecto, así
 *     que se reactivan después de cada export.
 *   - Migraciones con las claves desactivadas, cada una en su transacción, y copia
 *     de seguridad del archivo antes de migrar.
 *   - Al abrir: comprobación de integridad (quick_check). Si la BD está dañada, es
 *     de una versión más nueva o una migración falla, se lanza DatabaseOpenError y
 *     main/index.ts ofrece recuperarla. Nunca se arranca «en modo degradado».
 *   - Copia diaria automática y copias manuales en {userData}/backups, con
 *     restauración validada (restoreDatabaseBackup).
 */

import initSqlJs from 'sql.js';
import type { Database, SqlJsStatic } from 'sql.js';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'fs';
import { join } from 'path';
import { app } from 'electron';
import { LATEST_SCHEMA_VERSION, MigrationError, pendingMigrationVersions, runMigrations } from './migrations';
import {
  atomicCopyFileSync,
  atomicWriteFileSync,
  cleanupStaleTempFiles,
  createBackup,
  hasDailyBackup,
  inspectDatabaseBytes,
  isSafeBackupName,
  listBackups,
  type BackupInfo,
} from './db-files';
import { purgeTrash, recoverMissingMedia } from '../lib/media-trash';

const FLUSH_DELAY_MS = 250;
const RETRY_DELAY_MS = 2000;

let SQL: SqlJsStatic | null = null;
let db: Database | null = null;
let dirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

// ─── Estado de guardado (para la UI) ─────────────────────────────────────────

export interface SaveStatus {
  state: 'saved' | 'error';
  /** Mensaje del último error de escritura. */
  error?: string;
  /** ISO de la última escritura correcta. */
  lastSavedAt: string | null;
}

let saveStatus: SaveStatus = { state: 'saved', lastSavedAt: null };
let saveStatusListener: ((s: SaveStatus) => void) | null = null;

export function onSaveStatus(fn: (s: SaveStatus) => void): void {
  saveStatusListener = fn;
}

export function getSaveStatus(): SaveStatus {
  return { ...saveStatus };
}

function setSaveStatus(next: SaveStatus): void {
  const changed = next.state !== saveStatus.state || next.error !== saveStatus.error;
  saveStatus = next;
  if (changed) saveStatusListener?.(getSaveStatus());
}

// ─── Rutas ───────────────────────────────────────────────────────────────────

export function userDataDir(): string {
  return app.getPath('userData');
}

export function databaseFilePath(): string {
  return join(userDataDir(), 'midoo-books.db');
}

export function backupsDir(): string {
  return join(userDataDir(), 'backups');
}

export function trashDir(): string {
  return join(userDataDir(), 'trash');
}

function booksRootDir(): string {
  return join(userDataDir(), 'books');
}

/**
 * Ruta al WASM de sql.js. En desarrollo, node_modules; empaquetada, extraResources.
 */
function getWasmDir(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'sql.js', 'dist');
  }
  return join(app.getAppPath(), 'node_modules', 'sql.js', 'dist');
}

async function loadSqlJs(): Promise<SqlJsStatic> {
  if (!SQL) {
    SQL = await initSqlJs({ locateFile: (file: string) => join(getWasmDir(), file) });
  }
  return SQL;
}

// ─── Errores de apertura ─────────────────────────────────────────────────────

export type DatabaseOpenErrorKind = 'corrupt' | 'migration' | 'newer-schema' | 'io';

export class DatabaseOpenError extends Error {
  constructor(readonly kind: DatabaseOpenErrorKind, message: string, readonly detail?: string) {
    super(message);
    this.name = 'DatabaseOpenError';
  }
}

// ─── Apertura ────────────────────────────────────────────────────────────────

function enableForeignKeys(target: Database): void {
  target.run('PRAGMA foreign_keys = ON');
}

/**
 * Abre (o crea) la base de datos, comprueba su integridad y aplica migraciones.
 * Debe llamarse antes de registrar los handlers IPC. Lanza DatabaseOpenError.
 */
export async function openDatabase(): Promise<Database> {
  if (db) return db;
  const sql = await loadSqlJs();
  const dir = userDataDir();
  mkdirSync(dir, { recursive: true });
  cleanupStaleTempFiles(dir);
  const file = databaseFilePath();
  const isNew = !existsSync(file);

  let instance: Database;
  if (isNew) {
    instance = new sql.Database();
    console.log(`[DB] Nueva base de datos en: ${file}`);
  } else {
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(file);
    } catch (err) {
      throw new DatabaseOpenError('io', 'No se pudo leer el archivo de la base de datos.', String(err));
    }
    const check = inspectDatabaseBytes(sql, bytes);
    if (!check.ok) {
      throw new DatabaseOpenError('corrupt', 'La base de datos está dañada o no es de MIDOO Books.', check.error);
    }
    if (check.schemaVersion > LATEST_SCHEMA_VERSION) {
      throw new DatabaseOpenError(
        'newer-schema',
        'La base de datos se creó con una versión más nueva de MIDOO Books.',
        `Esquema v${check.schemaVersion}; esta versión de la app conoce hasta la v${LATEST_SCHEMA_VERSION}.`,
      );
    }
    instance = new sql.Database(bytes);
    console.log(`[DB] Base de datos cargada desde: ${file} (${check.books} libros, esquema v${check.schemaVersion})`);
  }

  // Migraciones: claves desactivadas, copia previa del archivo y una transacción por paso.
  instance.run('PRAGMA foreign_keys = OFF');
  const pending = pendingMigrationVersions(instance);
  if (!isNew && pending.length > 0) {
    try {
      const from = Math.min(...pending) - 1;
      const name = createBackup(file, backupsDir(), 'antes-de-migrar', new Date(), `v${from}`);
      console.log(`[DB] Copia antes de migrar: backups/${name}`);
    } catch (err) {
      instance.close();
      throw new DatabaseOpenError('io', 'No se pudo hacer la copia de seguridad previa a la actualización.', String(err));
    }
  }
  try {
    runMigrations(instance);
  } catch (err) {
    instance.close();
    const detail = err instanceof MigrationError ? err.message : String(err);
    throw new DatabaseOpenError(
      'migration',
      'No se pudo actualizar la base de datos a esta versión de la app. El archivo no se ha modificado.',
      detail,
    );
  }

  enableForeignKeys(instance);
  const fkIssues = instance.exec('PRAGMA foreign_key_check');
  if (fkIssues.length && fkIssues[0].values.length) {
    console.warn(`[DB] foreign_key_check: ${fkIssues[0].values.length} filas con referencias rotas.`);
  }

  db = instance;
  dirty = true;
  if (!flushDatabase()) {
    // No se pudo escribir ni siquiera al abrir: mejor no seguir sin poder guardar.
    const msg = saveStatus.error ?? 'error desconocido';
    db.close();
    db = null;
    throw new DatabaseOpenError('io', 'No se puede escribir en la carpeta de datos de la app.', msg);
  }

  runDailyMaintenance();
  return db;
}

/** Copia diaria, purga de la papelera de medios. Nunca lanza. */
function runDailyMaintenance(): void {
  try {
    if (!hasDailyBackup(backupsDir())) {
      const name = createBackup(databaseFilePath(), backupsDir(), 'diaria');
      console.log(`[DB] Copia diaria: backups/${name}`);
    }
  } catch (err) {
    console.warn('[DB] No se pudo crear la copia diaria:', err);
  }
  try {
    const purged = purgeTrash(trashDir());
    if (purged.length) console.log(`[DB] Papelera de medios: ${purged.length} elementos purgados.`);
  } catch (err) {
    console.warn('[DB] No se pudo purgar la papelera:', err);
  }
}

// ─── Escritura ───────────────────────────────────────────────────────────────

function scheduleFlush(ms: number): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushDatabase();
  }, ms);
}

/**
 * Marca la BD como modificada y programa la escritura en disco (agrupada).
 * Llamar después de cada escritura (INSERT/UPDATE/DELETE).
 */
export function persist(): void {
  if (!db) return;
  dirty = true;
  scheduleFlush(FLUSH_DELAY_MS);
}

/**
 * Escribe ya la BD en disco (atómico). Devuelve false si falló; en ese caso se
 * reintenta solo y la UI recibe el aviso. No llamar dentro de una transacción.
 */
export function flushDatabase(): boolean {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!db || !dirty) return true;
  try {
    const data = db.export();
    enableForeignKeys(db);
    atomicWriteFileSync(databaseFilePath(), data);
    dirty = false;
    setSaveStatus({ state: 'saved', lastSavedAt: new Date().toISOString() });
    return true;
  } catch (err) {
    try { enableForeignKeys(db); } catch { /* noop */ }
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[DB] Error al guardar en disco:', msg);
    setSaveStatus({ state: 'error', error: msg, lastSavedAt: saveStatus.lastSavedAt });
    scheduleFlush(RETRY_DELAY_MS);
    return false;
  }
}

/** ¿Hay cambios en memoria sin escribir? */
export function hasUnsavedChanges(): boolean {
  return dirty;
}

/**
 * Ejecuta `fn` en una transacción: o se aplican todos sus cambios o ninguno.
 * Admite anidamiento (las internas se integran en la externa).
 */
let txDepth = 0;
export function transaction<T>(fn: () => T): T {
  const d = getDatabase();
  if (txDepth > 0) return fn();
  d.run('BEGIN');
  txDepth++;
  try {
    const out = fn();
    d.run('COMMIT');
    return out;
  } catch (err) {
    try { d.run('ROLLBACK'); } catch { /* noop */ }
    throw err;
  } finally {
    txDepth--;
  }
}

/**
 * Retorna la instancia activa de la base de datos.
 * Lanza error si openDatabase() no fue llamado antes.
 */
export function getDatabase(): Database {
  if (!db) {
    throw new Error(
      '[DB] Base de datos no inicializada. Llama a openDatabase() en app.whenReady().'
    );
  }
  return db;
}

/**
 * Escribe lo pendiente y cierra. Devuelve false si no se pudo guardar (la BD
 * queda abierta para reintentar).
 */
export function closeDatabase(): boolean {
  if (!db) return true;
  if (!flushDatabase()) return false;
  db.close();
  db = null;
  console.log('[DB] Base de datos cerrada.');
  return true;
}

// ─── Copias de seguridad ─────────────────────────────────────────────────────

export interface BackupListItem extends BackupInfo {
  books: number | null;
  valid: boolean;
}

export async function listDatabaseBackups(): Promise<BackupListItem[]> {
  const sql = await loadSqlJs();
  return listBackups(backupsDir()).map(b => {
    try {
      const r = inspectDatabaseBytes(sql, readFileSync(join(backupsDir(), b.file)));
      return { ...b, books: r.ok ? r.books : null, valid: r.ok };
    } catch {
      return { ...b, books: null, valid: false };
    }
  });
}

/** Copia manual del estado actual. */
export function createManualBackup(): string {
  if (!flushDatabase()) throw new Error('No se pudo guardar el estado actual antes de copiarlo.');
  return createBackup(databaseFilePath(), backupsDir(), 'manual');
}

/** Copia automática antes de una operación destructiva (p. ej. borrar un libro). */
export function createSafetyBackup(kind: 'antes-de-borrar'): string {
  if (!flushDatabase()) throw new Error('No se pudo guardar el estado actual antes de copiarlo.');
  return createBackup(databaseFilePath(), backupsDir(), kind);
}

export interface RestoreResult {
  books: number;
  /** Copia del estado anterior, por si el usuario se arrepiente. */
  safetyBackup: string;
  /** Imágenes recuperadas desde la papelera de medios. */
  recoveredMedia: number;
}

/** Recupera desde la papelera las imágenes de la BD actual que falten en disco. */
function recoverMediaForCurrentDatabase(): number {
  if (!db) return 0;
  const rows = db.exec('SELECT book_id, storage_path FROM assets')[0]?.values ?? [];
  return recoverMissingMedia(
    booksRootDir(),
    trashDir(),
    rows.map(r => ({ bookId: String(r[0]), storagePath: String(r[1]) })),
  );
}

/**
 * Sustituye la BD actual por una copia de seguridad validada. Antes guarda una copia
 * «antes-de-restaurar» del estado actual.
 */
export async function restoreDatabaseBackup(file: string): Promise<RestoreResult> {
  if (!isSafeBackupName(file)) throw new Error('Nombre de copia no válido.');
  const src = join(backupsDir(), file);
  if (!existsSync(src)) throw new Error('La copia ya no existe.');
  const sql = await loadSqlJs();
  const check = inspectDatabaseBytes(sql, readFileSync(src));
  if (!check.ok) throw new Error(`La copia está dañada: ${check.error}`);
  if (check.schemaVersion > LATEST_SCHEMA_VERSION) {
    throw new Error('La copia es de una versión más nueva de MIDOO Books.');
  }
  if (!flushDatabase()) throw new Error('No se pudo guardar el estado actual antes de restaurar.');
  const safetyBackup = createBackup(databaseFilePath(), backupsDir(), 'antes-de-restaurar');

  db?.close();
  db = null;
  atomicCopyFileSync(src, databaseFilePath());
  await openDatabase();
  const recoveredMedia = recoverMediaForCurrentDatabase();
  return { books: check.books, safetyBackup, recoveredMedia };
}

/**
 * Recuperación al arrancar con la BD dañada: aparta el archivo dañado
 * (midoo-books.db.danada-<fecha>) y pone en su lugar la copia válida más reciente.
 * Devuelve el nombre de la copia usada o null si no hay ninguna válida.
 */
export async function replaceDamagedDatabaseWithLatestBackup(): Promise<string | null> {
  const candidates = (await listDatabaseBackups()).filter(b => b.valid);
  const best = candidates[0];
  if (!best) return null;
  const file = databaseFilePath();
  if (existsSync(file)) {
    const stampStr = new Date().toISOString().replace(/[:.]/g, '-');
    renameSync(file, `${file}.danada-${stampStr}`);
  }
  atomicCopyFileSync(join(backupsDir(), best.file), file);
  return best.file;
}

/** Tras abrir con éxito después de una recuperación, recupera imágenes perdidas. */
export function recoverMissingMediaAfterRecovery(): number {
  try {
    return recoverMediaForCurrentDatabase();
  } catch {
    return 0;
  }
}
