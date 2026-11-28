import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  atomicWriteFileSync,
  backupFileName,
  cleanupStaleTempFiles,
  createBackup,
  inspectDatabaseBytes,
  isSafeBackupName,
  listBackups,
  pruneBackups,
} from './db-files';
import { LATEST_SCHEMA_VERSION, MigrationError, pendingMigrationVersions, runMigrations } from './migrations';
import { moveAssetFileToTrash, moveBookFolderToTrash, purgeTrash, recoverMissingMedia } from '../lib/media-trash';

let SQL: SqlJsStatic;
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'midoo-')); dirs.push(d); return d; };

beforeAll(async () => { SQL = await initSqlJs(); });
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function migratedDb() {
  const db = new SQL.Database();
  db.run('PRAGMA foreign_keys = OFF');
  runMigrations(db);
  db.run('PRAGMA foreign_keys = ON');
  return db;
}

function seedBook(db: InstanceType<SqlJsStatic['Database']>, id = 'b1') {
  const ts = '2026-01-01';
  db.run(`INSERT INTO book_projects (id, title, created_at, updated_at) VALUES (?, 'Libro', ?, ?)`, [id, ts, ts]);
  db.run(`INSERT INTO layout_settings (id, book_id, created_at, updated_at) VALUES (?, ?, ?, ?)`, [`l-${id}`, id, ts, ts]);
  db.run(`INSERT INTO document_sections (id, book_id, section_type, title, order_index, created_at, updated_at)
          VALUES (?, ?, 'CHAPTER', 'Cap', 0, ?, ?)`, [`s-${id}`, id, ts, ts]);
  db.run(`INSERT INTO document_blocks (id, section_id, block_type, order_index, created_at, updated_at)
          VALUES (?, ?, 'PARAGRAPH', 0, ?, ?)`, [`k-${id}`, `s-${id}`, ts, ts]);
}

const count = (db: InstanceType<SqlJsStatic['Database']>, sql: string) => Number(db.exec(sql)[0]?.values[0]?.[0] ?? 0);

describe('escritura atómica', () => {
  it('escribe, sobrescribe y no deja temporales', () => {
    const d = tmp();
    const f = join(d, 'midoo-books.db');
    atomicWriteFileSync(f, new Uint8Array([1, 2, 3]));
    atomicWriteFileSync(f, new Uint8Array([4, 5]));
    expect([...readFileSync(f)]).toEqual([4, 5]);
    expect(readdirSync(d)).toEqual(['midoo-books.db']);
  });

  it('limpia temporales de escrituras interrumpidas', () => {
    const d = tmp();
    writeFileSync(join(d, '.midoo-books.db.123.456.tmp'), 'x');
    writeFileSync(join(d, 'midoo-books.db'), 'y');
    expect(cleanupStaleTempFiles(d)).toBe(1);
    expect(readdirSync(d)).toEqual(['midoo-books.db']);
  });
});

describe('copias de seguridad', () => {
  it('nombres, retención por tipo y orden', () => {
    const d = tmp();
    const db = join(d, 'midoo-books.db');
    writeFileSync(db, 'datos');
    const bk = join(d, 'backups');
    for (let i = 1; i <= 9; i++) {
      const name = createBackup(db, bk, 'diaria', new Date(2026, 0, i));
      utimesSync(join(bk, name), new Date(2026, 0, i), new Date(2026, 0, i));
    }
    pruneBackups(bk);
    const list = listBackups(bk);
    expect(list).toHaveLength(7);
    expect(list[0].file).toBe('diaria-2026-01-09.db');
    expect(list.at(-1)!.file).toBe('diaria-2026-01-03.db');
    expect(backupFileName('antes-de-migrar', new Date(2026, 10, 22, 9, 5, 7), 'v14'))
      .toBe('antes-de-migrar-v14-2026-11-22_090507.db');
  });

  it('solo acepta nombres de copia sin rutas', () => {
    expect(isSafeBackupName('diaria-2026-01-01.db')).toBe(true);
    expect(isSafeBackupName('../midoo-books.db')).toBe(false);
    expect(isSafeBackupName('/etc/passwd')).toBe(false);
    expect(isSafeBackupName('cualquiera.db')).toBe(false);
  });
});

describe('inspección de una BD', () => {
  it('acepta una BD de MIDOO y rechaza archivos dañados', () => {
    const db = migratedDb();
    seedBook(db);
    const bytes = db.export();
    const ok = inspectDatabaseBytes(SQL, bytes);
    expect(ok).toMatchObject({ ok: true, books: 1, schemaVersion: LATEST_SCHEMA_VERSION });
    expect(inspectDatabaseBytes(SQL, new TextEncoder().encode('no soy sqlite')).ok).toBe(false);
    expect(inspectDatabaseBytes(SQL, bytes.slice(0, 1500)).ok).toBe(false);
    expect(inspectDatabaseBytes(SQL, new SQL.Database().export()).ok).toBe(false);
  });
});

describe('claves foráneas y migraciones', () => {
  it('borrar un libro borra en cascada secciones, bloques y maqueta', () => {
    const db = migratedDb();
    seedBook(db, 'b1');
    seedBook(db, 'b2');
    db.run(`DELETE FROM book_projects WHERE id = 'b1'`);
    expect(count(db, `SELECT COUNT(*) FROM document_sections`)).toBe(1);
    expect(count(db, `SELECT COUNT(*) FROM document_blocks`)).toBe(1);
    expect(count(db, `SELECT COUNT(*) FROM layout_settings`)).toBe(1);
  });

  it('export() de sql.js desactiva las claves: hay que reactivarlas (connection.ts lo hace)', () => {
    const db = migratedDb();
    expect(count(db, 'PRAGMA foreign_keys')).toBe(1);
    db.export();
    expect(count(db, 'PRAGMA foreign_keys')).toBe(0);
    db.run('PRAGMA foreign_keys = ON');
    expect(count(db, 'PRAGMA foreign_keys')).toBe(1);
  });

  it('v15 elimina filas huérfanas de borrados antiguos', () => {
    const db = migratedDb();
    seedBook(db, 'b1');
    seedBook(db, 'viejo');
    db.run('PRAGMA foreign_keys = OFF');
    db.run(`DELETE FROM book_projects WHERE id = 'viejo'`); // como antes de P0-3: deja huérfanos
    db.run('DELETE FROM schema_migrations WHERE version = 15');
    expect(pendingMigrationVersions(db)).toEqual([15]);
    runMigrations(db);
    expect(count(db, 'SELECT COUNT(*) FROM document_sections')).toBe(1);
    expect(count(db, 'SELECT COUNT(*) FROM document_blocks')).toBe(1);
    expect(count(db, 'SELECT COUNT(*) FROM layout_settings')).toBe(1);
    expect(db.exec('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('una migración que falla se revierte entera y no queda marcada', () => {
    const db = migratedDb();
    seedBook(db, 'viejo');
    db.run('PRAGMA foreign_keys = OFF');
    db.run(`DELETE FROM book_projects WHERE id = 'viejo'`);
    db.run('DELETE FROM schema_migrations WHERE version = 15');
    db.run('DROP TABLE snapshots'); // v15 fallará al limpiar snapshots
    expect(() => runMigrations(db)).toThrow(MigrationError);
    // Los DELETE previos de v15 se revirtieron: los huérfanos siguen ahí.
    expect(count(db, 'SELECT COUNT(*) FROM document_sections')).toBe(1);
    expect(pendingMigrationVersions(db)).toEqual([15]);
  });
});

describe('papelera de medios', () => {
  it('mueve, recupera lo que falta y purga a los 30 días', () => {
    const root = tmp();
    const books = join(root, 'books');
    const trash = join(root, 'trash');
    mkdirSync(join(books, 'b1', 'media'), { recursive: true });
    writeFileSync(join(books, 'b1', 'media', 'a.jpg'), 'A');
    writeFileSync(join(books, 'b1', 'media', 'b.jpg'), 'B');

    moveAssetFileToTrash(books, trash, 'b1', 'media/b.jpg', new Date(2026, 10, 1));
    expect(existsSync(join(books, 'b1', 'media', 'b.jpg'))).toBe(false);
    moveBookFolderToTrash(books, trash, 'b1', new Date(2026, 10, 20));
    expect(existsSync(join(books, 'b1'))).toBe(false);

    const n = recoverMissingMedia(books, trash, [
      { bookId: 'b1', storagePath: 'media/a.jpg' },
      { bookId: 'b1', storagePath: 'media/b.jpg' },
      { bookId: 'b2', storagePath: 'media/c.jpg' },
    ]);
    expect(n).toBe(2);
    expect(readFileSync(join(books, 'b1', 'media', 'b.jpg'), 'utf8')).toBe('B');

    const purged = purgeTrash(trash, new Date(2026, 11, 5));
    expect(purged).toHaveLength(1); // el del 1 nov; el del 20 nov aún no
  });
});
