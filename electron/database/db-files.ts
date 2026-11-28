/**
 * electron/database/db-files.ts
 *
 * Operaciones de archivo de la base de datos, sin dependencias de Electron
 * (se prueban con Vitest en Node):
 *
 *   - Escritura atómica: se escribe un temporal en la misma carpeta, se fuerza a
 *     disco (fsync) y se renombra encima del original. Si el proceso muere a mitad,
 *     el archivo anterior queda intacto: nunca hay una BD a medio escribir.
 *   - Copias de seguridad rotativas en {userData}/backups:
 *       diaria-AAAA-MM-DD.db            una por día de uso (se guardan 7)
 *       antes-de-migrar-vN-<fecha>.db   antes de actualizar el esquema (3)
 *       antes-de-restaurar-<fecha>.db   antes de restaurar otra copia (3)
 *       antes-de-borrar-<fecha>.db      antes de eliminar un libro (5)
 *       manual-<fecha>.db               creadas por el usuario (10)
 *   - Inspección de una BD (abre una copia en memoria y comprueba integridad).
 */

import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'fs';
import { basename, dirname, join } from 'path';
import type { SqlJsStatic } from 'sql.js';

// ─── Escritura atómica ───────────────────────────────────────────────────────

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** fsync de la carpeta para que el rename sobreviva a un corte de luz (POSIX). */
function fsyncDir(dir: string): void {
  if (process.platform === 'win32') return;
  try {
    const fd = openSync(dir, 'r');
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } catch {
    /* algunos sistemas de archivos no lo permiten: no es crítico */
  }
}

/**
 * Renombra con reintentos: en Windows un antivirus o el indexador pueden tener el
 * archivo abierto un instante (EPERM / EBUSY).
 */
function renameWithRetry(from: string, to: string, attempts = 6): void {
  for (let i = 0; ; i++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (i >= attempts - 1 || !RETRYABLE.has(code)) throw err;
      sleepSync(40 * (i + 1));
    }
  }
}

/** Escribe `data` en `filePath` de forma atómica (temporal + fsync + rename). */
export function atomicWriteFileSync(filePath: string, data: Uint8Array): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const fd = openSync(tmp, 'w');
  try {
    let off = 0;
    while (off < data.length) off += writeSync(fd, data, off, data.length - off);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    renameWithRetry(tmp, filePath);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* noop */ }
    throw err;
  }
  fsyncDir(dir);
}

/** Copia atómica de un archivo (copia a temporal + rename). */
export function atomicCopyFileSync(src: string, dest: string): void {
  const dir = dirname(dest);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${basename(dest)}.${process.pid}.${Date.now()}.tmp`);
  copyFileSync(src, tmp);
  const fd = openSync(tmp, 'r+');
  try { fsyncSync(fd); } finally { closeSync(fd); }
  try {
    renameWithRetry(tmp, dest);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* noop */ }
    throw err;
  }
  fsyncDir(dir);
}

/** Borra temporales huérfanos de escrituras interrumpidas. */
export function cleanupStaleTempFiles(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const f of readdirSync(dir)) {
    if (/^\..+\.\d+\.\d+\.tmp$/.test(f)) {
      try { unlinkSync(join(dir, f)); n++; } catch { /* noop */ }
    }
  }
  return n;
}

// ─── Copias de seguridad ─────────────────────────────────────────────────────

export type BackupKind = 'diaria' | 'antes-de-migrar' | 'antes-de-restaurar' | 'antes-de-borrar' | 'manual';

export const BACKUP_RETENTION: Record<BackupKind, number> = {
  'diaria': 7,
  'antes-de-migrar': 3,
  'antes-de-restaurar': 3,
  'antes-de-borrar': 5,
  'manual': 10,
};

export interface BackupInfo {
  file: string;
  kind: BackupKind;
  /** ISO de creación (mtime del archivo). */
  createdAt: string;
  sizeBytes: number;
}

function pad(n: number): string { return String(n).padStart(2, '0'); }

export function localDateStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function timeStamp(d: Date): string {
  return `${localDateStamp(d)}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function backupFileName(kind: BackupKind, now: Date, extra = ''): string {
  if (kind === 'diaria') return `diaria-${localDateStamp(now)}.db`;
  const suffix = extra ? `-${extra}` : '';
  return `${kind}${suffix}-${timeStamp(now)}.db`;
}

export function backupKindOf(file: string): BackupKind | null {
  if (!file.endsWith('.db')) return null;
  for (const k of ['antes-de-restaurar', 'antes-de-migrar', 'antes-de-borrar', 'diaria', 'manual'] as BackupKind[]) {
    if (file.startsWith(`${k}-`)) return k;
  }
  return null;
}

/** Copias de la carpeta, de la más reciente a la más antigua. */
export function listBackups(dir: string): BackupInfo[] {
  if (!existsSync(dir)) return [];
  const out: BackupInfo[] = [];
  for (const file of readdirSync(dir)) {
    const kind = backupKindOf(file);
    if (!kind) continue;
    try {
      const st = statSync(join(dir, file));
      if (!st.isFile()) continue;
      out.push({ file, kind, createdAt: st.mtime.toISOString(), sizeBytes: st.size });
    } catch { /* noop */ }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.file.localeCompare(a.file));
}

/** Aplica la política de retención por tipo. Devuelve los archivos borrados. */
export function pruneBackups(dir: string, retention = BACKUP_RETENTION): string[] {
  const removed: string[] = [];
  const byKind = new Map<BackupKind, BackupInfo[]>();
  for (const b of listBackups(dir)) {
    const list = byKind.get(b.kind) ?? [];
    list.push(b);
    byKind.set(b.kind, list);
  }
  for (const [kind, list] of byKind) {
    for (const b of list.slice(retention[kind])) {
      try { unlinkSync(join(dir, b.file)); removed.push(b.file); } catch { /* noop */ }
    }
  }
  return removed;
}

/** Copia la BD a la carpeta de copias. Devuelve el nombre del archivo creado. */
export function createBackup(dbPath: string, dir: string, kind: BackupKind, now = new Date(), extra = ''): string {
  mkdirSync(dir, { recursive: true });
  const file = backupFileName(kind, now, extra);
  atomicCopyFileSync(dbPath, join(dir, file));
  pruneBackups(dir);
  return file;
}

export function hasDailyBackup(dir: string, now = new Date()): boolean {
  return existsSync(join(dir, backupFileName('diaria', now)));
}

/** Nombre seguro de copia: solo archivos de la carpeta, sin rutas. */
export function isSafeBackupName(name: string): boolean {
  return basename(name) === name && backupKindOf(name) !== null && !name.includes('..');
}

// ─── Inspección ──────────────────────────────────────────────────────────────

export interface DatabaseInspection {
  ok: boolean;
  error?: string;
  books: number;
  schemaVersion: number;
}

/**
 * Abre `bytes` en una BD en memoria y comprueba que es SQLite íntegro y de MIDOO
 * (tiene la tabla book_projects). No modifica nada.
 */
export function inspectDatabaseBytes(SQL: SqlJsStatic, bytes: Uint8Array): DatabaseInspection {
  let db: InstanceType<SqlJsStatic['Database']> | null = null;
  try {
    db = new SQL.Database(bytes);
    const qc = db.exec('PRAGMA quick_check');
    const verdict = String(qc[0]?.values[0]?.[0] ?? '');
    if (verdict !== 'ok') return { ok: false, error: `quick_check: ${verdict || 'sin respuesta'}`, books: 0, schemaVersion: 0 };
    const t = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='book_projects'");
    if (!t.length) return { ok: false, error: 'No es una base de datos de MIDOO Books', books: 0, schemaVersion: 0 };
    const books = Number(db.exec('SELECT COUNT(*) FROM book_projects')[0]?.values[0]?.[0] ?? 0);
    let schemaVersion = 0;
    try {
      schemaVersion = Number(db.exec('SELECT MAX(version) FROM schema_migrations')[0]?.values[0]?.[0] ?? 0);
    } catch { /* sin tabla de migraciones */ }
    return { ok: true, books, schemaVersion };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), books: 0, schemaVersion: 0 };
  } finally {
    db?.close();
  }
}
